import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import crypto from 'node:crypto'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { connectRedis, rateLimitCheck } from '../utils/redis'
import { getClientAddress } from '../utils/request'
import { apiLogger } from '../utils/logger'
import { getSiteBase, sendConfirmEmailIfEnabled, type NewsletterEmailResult } from '../utils/email'

const router = new Hono()

/** The archive asks for one page; the read can never widen past this. */
export const MAX_ISSUES_PAGE = 60
// frontend/src/lib/newsletter-archive.ts asks for 50 per page; the route default must agree or the
// archive quietly drops the last ten issues of every page.
export const DEFAULT_ISSUES_PAGE = 50

const EMAIL_MAX_LENGTH = 254
const QUERY_MAX_LENGTH = 200

export const NEWSLETTER_SOURCES = ['footer', 'search-zero', 'archive'] as const
export type NewsletterSource = (typeof NEWSLETTER_SOURCES)[number]

const subscribeSchema = z.object({
    email: z.string().email().max(EMAIL_MAX_LENGTH),
    source: z.enum(NEWSLETTER_SOURCES),
    query: z.string().trim().max(QUERY_MAX_LENGTH).optional(),
    // Honeypot — legit clients always send empty/missing; bots fill it in.
    company: z.string().max(100).optional(),
})

export type NewsletterSubscribeInput = z.infer<typeof subscribeSchema>

export interface NewsletterSubscriberDoc {
    email: string
    status: 'pending' | 'confirmed' | 'unsubscribed'
    source: NewsletterSource | string
    query?: string
    confirmToken?: string
    unsubscribeToken: string
    consentAt: Date
    ip: string
    createdAt: Date
    confirmedAt?: Date
    unsubscribedAt?: Date
}

/**
 * Pure email check shared with tests. Keeps route + job validation in sync.
 */
export function isValidNewsletterEmail(email: unknown): boolean {
    const result = z.string().email().max(EMAIL_MAX_LENGTH).safeParse(email)
    return result.success
}

/**
 * ESP decision for P1: stay on Resend (see watchlists-alerts.md ESP note —
 * Indian ESP evaluation deferred until scale forces it).
 * Unsubscribe links are HMAC-signed so they work without login.
 * Prefers a dedicated secret, falls back to the admin JWT secret, then dev-only default.
 */
export function getNewsletterUnsubSecret(): string {
    const secret = process.env.NEWSLETTER_UNSUB_SECRET ?? process.env.ADMIN_JWT_SECRET
    if (!secret) {
        throw new Error('NEWSLETTER_UNSUB_SECRET or ADMIN_JWT_SECRET must be set')
    }
    return secret
}

export function createUnsubscribeToken(email: string, secret: string): string {
    const normalized = email.trim().toLowerCase()
    return crypto.createHmac('sha256', secret).update(normalized).digest('hex')
}

export function verifyUnsubscribeToken(email: string, token: string, secret: string): boolean {
    try {
        const expected = createUnsubscribeToken(email, secret)
        const a = Buffer.from(expected, 'hex')
        const b = Buffer.from(token, 'hex')
        if (a.length !== b.length) return false
        return crypto.timingSafeEqual(a, b)
    } catch {
        return false
    }
}

export function createConfirmToken(): string {
    return crypto.randomBytes(32).toString('hex')
}

/**
 * A duplicate submit for a still-pending row is a resend, not a dead end.
 *
 * The first attempt may have failed (provider down, a timeout) or the mail may have been lost;
 * without this the subscriber has no way to ask for another one and stays pending forever. A
 * confirmed or unsubscribed row still answers 409.
 */
export async function resendPendingConfirmation(
    existing: NewsletterSubscriberDoc | null,
    send: (email: string, confirmUrl: string) => Promise<NewsletterEmailResult> = sendConfirmEmailIfEnabled,
): Promise<{ resent: boolean; emailSent: boolean }> {
    if (!existing || existing.status !== 'pending' || !existing.confirmToken) {
        return { resent: false, emailSent: false }
    }
    const confirmUrl = `${getSiteBase()}/newsletter/confirm?token=${encodeURIComponent(existing.confirmToken)}`
    const result = await send(existing.email, confirmUrl)
    return { resent: true, emailSent: result.ok }
}

/**
 * A previously unsubscribed reader who submits their address again is asking to rejoin,
 * not hitting a permanent lockout. Generates a fresh confirmation token, resets the row to
 * `pending`, clears `unsubscribedAt`, and sends a new double-opt-in confirmation email.
 */
export async function reactivateUnsubscribedSubscriber(
    existing: NewsletterSubscriberDoc | null,
    input: { source: NewsletterSource; ip: string; query?: string },
    update: (
        email: string,
        setFields: {
            status: 'pending'
            confirmToken: string
            consentAt: Date
            source: NewsletterSource
            ip: string
            query?: string
        },
    ) => Promise<void>,
    send: (email: string, confirmUrl: string) => Promise<NewsletterEmailResult> = sendConfirmEmailIfEnabled,
    createToken: () => string = createConfirmToken,
): Promise<{ reactivated: boolean; emailSent: boolean; confirmToken?: string }> {
    if (!existing || existing.status !== 'unsubscribed') {
        return { reactivated: false, emailSent: false }
    }
    const confirmToken = createToken()
    await update(existing.email, {
        status: 'pending',
        confirmToken,
        consentAt: new Date(),
        source: input.source,
        ip: input.ip,
        ...(input.query ? { query: input.query } : {}),
    })
    const confirmUrl = `${getSiteBase()}/newsletter/confirm?token=${encodeURIComponent(confirmToken)}`
    const result = await send(existing.email, confirmUrl)
    return { reactivated: true, emailSent: result.ok, confirmToken }
}

/**
 * Which row a duplicate subscribe hit, for the 409 body (FSA-05c).
 *
 * Only confirmed and unsubscribed are named: a pending row reaching the 409
 * (no confirm token to resend to) and a failed lookup stay unnamed, and the
 * form falls back to neutral copy.
 */
export function duplicateSubscribeStatus(
    existing: NewsletterSubscriberDoc | null,
): 'confirmed' | 'unsubscribed' | null {
    if (!existing) return null
    if (existing.status === 'confirmed') return 'confirmed'
    if (existing.status === 'unsubscribed') return 'unsubscribed'
    return null
}

export type UnsubscribeProcessResult =
    | { status: 200; body: { ok: true; already?: true } }
    | { status: 400; body: { error: 'missing_token' } }
    | { status: 404; body: { error: 'invalid_token' } }

/**
 * Pure unsubscribe verification and state transition shared by GET /newsletter/unsubscribe
 * (browser links) and POST /newsletter/unsubscribe (RFC 8058 one-click mail clients).
 */
export async function processNewsletterUnsubscribe(
    rawToken: string,
    deps: {
        secret: string
        findByToken: (token: string) => Promise<NewsletterSubscriberDoc | null>
        markUnsubscribed: (token: string, at: Date) => Promise<void>
    },
): Promise<UnsubscribeProcessResult> {
    const token = rawToken.trim()
    if (!token) {
        return { status: 400, body: { error: 'missing_token' } }
    }
    const existing = await deps.findByToken(token)
    if (!existing) {
        return { status: 404, body: { error: 'invalid_token' } }
    }
    // Defense in depth: recompute HMAC so forged tokens never match even on lookup collision.
    if (!verifyUnsubscribeToken(existing.email, token, deps.secret)) {
        apiLogger.warn('Newsletter unsubscribe token mismatch', { email: existing.email })
        return { status: 404, body: { error: 'invalid_token' } }
    }
    if (existing.status === 'unsubscribed') {
        return { status: 200, body: { ok: true, already: true } }
    }
    await deps.markUnsubscribed(token, new Date())
    apiLogger.info('Newsletter unsubscribe', { email: existing.email })
    return { status: 200, body: { ok: true } }
}

// Local in-memory rate limit state used when Redis is unavailable (mirrors waitlist.ts)
type LocalRateEntry = { count: number; expiresAt: number }
const recent = new Map<string, LocalRateEntry>()
const WINDOW = 60 * 1000 // 1 minute
const MAX_PER_WINDOW = 10
const MAX_TRACKED_IPS = 1000

router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

function pruneRecent(now: number) {
    for (const [ip, entry] of recent) {
        if (entry.expiresAt <= now) {
            recent.delete(ip)
        }
    }
    if (recent.size <= MAX_TRACKED_IPS) {
        return
    }
    const entries = Array.from(recent.entries())
    entries.sort((a, b) => a[1].expiresAt - b[1].expiresAt)
    for (const [ip] of entries) {
        recent.delete(ip)
        if (recent.size <= MAX_TRACKED_IPS) {
            break
        }
    }
}

function applyLocalRateLimit(ip: string, now: number) {
    pruneRecent(now)
    const entry = recent.get(ip)
    if (!entry || entry.expiresAt <= now) {
        recent.set(ip, { count: 1, expiresAt: now + WINDOW })
        return { allowed: true, remaining: MAX_PER_WINDOW - 1, resetAt: now + WINDOW }
    }
    entry.count += 1
    return {
        allowed: entry.count <= MAX_PER_WINDOW,
        remaining: Math.max(0, MAX_PER_WINDOW - entry.count),
        resetAt: entry.expiresAt,
    }
}

async function applyRateLimit(c: { header: (k: string, v: string) => void }, ip: string, env: { USE_REDIS_RATE_LIMIT?: string; REDIS_URL?: string }): Promise<{ allowed: boolean }> {
    const useRedis = env.USE_REDIS_RATE_LIMIT === '1' && env.REDIS_URL
    if (useRedis && env.REDIS_URL) {
        try {
            await connectRedis(env.REDIS_URL)
            const rateLimit = await rateLimitCheck(`newsletter:${ip}`, MAX_PER_WINDOW, 60)
            c.header('X-RateLimit-Limit', String(MAX_PER_WINDOW))
            c.header('X-RateLimit-Remaining', String(rateLimit.remaining))
            c.header('X-RateLimit-Reset', String(rateLimit.resetAt))
            if (!rateLimit.allowed) {
                apiLogger.warn('Rate limit exceeded', { ip, endpoint: 'newsletter-subscribe' })
                return { allowed: false }
            }
            return { allowed: true }
        } catch (redisError) {
            apiLogger.error('Redis rate limit error, falling back to in-memory', {
                error: redisError instanceof Error ? redisError.message : 'Unknown error',
            })
        }
    }
    const now = Date.now()
    const localResult = applyLocalRateLimit(ip, now)
    c.header('X-RateLimit-Limit', String(MAX_PER_WINDOW))
    c.header('X-RateLimit-Remaining', String(localResult.remaining))
    c.header('X-RateLimit-Reset', String(localResult.resetAt))
    if (!localResult.allowed) {
        apiLogger.warn('Rate limit exceeded (in-memory)', { ip, endpoint: 'newsletter-subscribe' })
        return { allowed: false }
    }
    return { allowed: true }
}

router.post('/newsletter/subscribe', async (c) => {
    const body = await c.req.json().catch(() => null)
    const parsed = subscribeSchema.safeParse(body)
    if (!parsed.success) {
        apiLogger.debug('Invalid newsletter subscription', { errors: parsed.error.format() })
        return c.json({ error: 'invalid_email' }, 400)
    }

    // Honeypot: silently accept so bots learn nothing.
    if (parsed.data.company && parsed.data.company.trim() !== '') {
        apiLogger.debug('Newsletter honeypot triggered')
        return c.json({ ok: true, pending: true })
    }

    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const db = getDb()

    const ip = getClientAddress(c)
    apiLogger.debug('Processing newsletter subscription', { email: parsed.data.email, ip })

    const rate = await applyRateLimit(c, ip, env)
    if (!rate.allowed) {
        return c.json({ error: 'rate_limited' }, 429)
    }

    try {
        const email = parsed.data.email.trim().toLowerCase()
        const confirmToken = createConfirmToken()
        const unsubscribeToken = createUnsubscribeToken(email, getNewsletterUnsubSecret())
        const document: NewsletterSubscriberDoc = {
            email,
            status: 'pending',
            source: parsed.data.source,
            ...(parsed.data.query ? { query: parsed.data.query } : {}),
            confirmToken,
            unsubscribeToken,
            consentAt: new Date(),
            ip,
            createdAt: new Date(),
        }

        const res = await db.collection<NewsletterSubscriberDoc>('newsletter_subscribers').insertOne(document)

        apiLogger.info('Newsletter subscriber created (pending double opt-in)', {
            email,
            source: parsed.data.source,
            id: res.insertedId.toString(),
        })

        // Double opt-in: the confirm email is awaited so the page can tell the truth about whether
        // a mail left. Sending is disabled in development and without a key, and a failed send
        // never fails the subscription — the maker can ask again and the resend link lands here.
        const confirmUrl = `${getSiteBase()}/newsletter/confirm?token=${encodeURIComponent(confirmToken)}`
        const emailResult = await sendConfirmEmailIfEnabled(email, confirmUrl)

        return c.json({ ok: true, pending: true, id: res.insertedId, emailSent: emailResult.ok })
    } catch (err: unknown) {
        if (err && typeof err === 'object' && 'code' in err && err.code === 11000) {
            apiLogger.debug('Duplicate newsletter attempt', { email: parsed.data.email })
            let existing: NewsletterSubscriberDoc | null = null
            try {
                existing = await db
                    .collection<NewsletterSubscriberDoc>('newsletter_subscribers')
                    .findOne({ email: parsed.data.email.trim().toLowerCase() })
            } catch {
                // The duplicate lookup is best effort; the ordinary 409 answer still stands.
            }
            const outcome = await resendPendingConfirmation(existing)
            if (outcome.resent) {
                return c.json({ ok: true, pending: true, resent: true, emailSent: outcome.emailSent })
            }
            const reactivated = await reactivateUnsubscribedSubscriber(
                existing,
                {
                    source: parsed.data.source,
                    ip,
                    ...(parsed.data.query ? { query: parsed.data.query } : {}),
                },
                async (subscriberEmail, setFields) => {
                    await db.collection<NewsletterSubscriberDoc>('newsletter_subscribers').updateOne(
                        { email: subscriberEmail },
                        {
                            $set: setFields,
                            $unset: { unsubscribedAt: '' },
                        },
                    )
                },
            )
            if (reactivated.reactivated) {
                apiLogger.info('Newsletter subscriber reactivated (pending double opt-in)', {
                    email: parsed.data.email.trim().toLowerCase(),
                    source: parsed.data.source,
                })
                return c.json({ ok: true, pending: true, reactivated: true, emailSent: reactivated.emailSent })
            }
            const status = duplicateSubscribeStatus(existing)
            return c.json({ error: 'already_exists', ...(status ? { status } : {}) }, 409)
        }
        apiLogger.error('Newsletter subscription error', {
            error: err instanceof Error ? err.message : 'Unknown error',
            code: err && typeof err === 'object' && 'code' in err ? err.code : undefined,
        })
        return c.json({ error: 'server_error' }, 500)
    }
})

router.get('/newsletter/confirm', async (c) => {
    const token = (c.req.query('token') ?? '').trim()
    if (!token) {
        return c.json({ error: 'missing_token' }, 400)
    }
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const db = getDb()
    try {
        const existing = await db.collection<NewsletterSubscriberDoc>('newsletter_subscribers').findOne({ confirmToken: token })
        if (!existing) {
            return c.json({ error: 'invalid_token' }, 404)
        }
        if (existing.status === 'confirmed') {
            return c.json({ ok: true, already: true })
        }
        await db.collection<NewsletterSubscriberDoc>('newsletter_subscribers').updateOne(
            { confirmToken: token },
            { $set: { status: 'confirmed', confirmedAt: new Date() } },
        )
        apiLogger.info('Newsletter subscription confirmed', { email: existing.email })
        return c.json({ ok: true })
    } catch (err) {
        apiLogger.error('Newsletter confirm error', {
            error: err instanceof Error ? err.message : 'Unknown error',
        })
        return c.json({ error: 'server_error' }, 500)
    }
})

async function extractPostUnsubscribeToken(c: {
    req: {
        query: (key: string) => string | undefined
        header: (name: string) => string | undefined
        text: () => Promise<string>
    }
}): Promise<string> {
    const queryToken = (c.req.query('token') ?? '').trim()
    if (queryToken) return queryToken

    const contentType = (c.req.header('content-type') ?? '').toLowerCase()
    const raw = await c.req.text().catch(() => '')
    if (!raw.trim()) return ''

    if (contentType.includes('application/json')) {
        try {
            const parsed = JSON.parse(raw) as { token?: unknown }
            return typeof parsed?.token === 'string' ? parsed.token.trim() : ''
        } catch {
            return ''
        }
    }

    const params = new URLSearchParams(raw)
    return (params.get('token') ?? '').trim()
}

async function handleUnsubscribe(token: string) {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const db = getDb()
    const secret = getNewsletterUnsubSecret()
    return processNewsletterUnsubscribe(token, {
        secret,
        findByToken: (t) => db.collection<NewsletterSubscriberDoc>('newsletter_subscribers').findOne({ unsubscribeToken: t }),
        markUnsubscribed: async (t, at) => {
            await db.collection<NewsletterSubscriberDoc>('newsletter_subscribers').updateOne(
                { unsubscribeToken: t },
                { $set: { status: 'unsubscribed', unsubscribedAt: at } },
            )
        },
    })
}

router.get('/newsletter/unsubscribe', async (c) => {
    const token = (c.req.query('token') ?? '').trim()
    if (!token) {
        return c.json({ error: 'missing_token' }, 400)
    }
    try {
        const result = await handleUnsubscribe(token)
        return c.json(result.body, result.status)
    } catch (err) {
        apiLogger.error('Newsletter unsubscribe error', {
            error: err instanceof Error ? err.message : 'Unknown error',
        })
        return c.json({ error: 'server_error' }, 500)
    }
})

// RFC 8058 one-click unsubscribe: mail clients POST `List-Unsubscribe=One-Click`
// to the List-Unsubscribe URL with the HMAC token in query or form body.
router.post('/newsletter/unsubscribe', async (c) => {
    const token = await extractPostUnsubscribeToken(c)
    if (!token) {
        return c.json({ error: 'missing_token' }, 400)
    }
    try {
        const result = await handleUnsubscribe(token)
        return c.json(result.body, result.status)
    } catch (err) {
        apiLogger.error('Newsletter one-click unsubscribe error', {
            error: err instanceof Error ? err.message : 'Unknown error',
        })
        return c.json({ error: 'server_error' }, 500)
    }
})

router.get('/newsletter/issues', async (c) => {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const db = getDb()
    try {
        // The archive asks for one page; a missing or silly limit must never widen the read.
        const requested = Number.parseInt(c.req.query('limit') ?? '', 10)
        const limit = Number.isNaN(requested)
            ? DEFAULT_ISSUES_PAGE
            : Math.max(1, Math.min(requested, MAX_ISSUES_PAGE))
        const issues = await db
            .collection('newsletter_issues')
            .find({})
            .sort({ number: -1 })
            .limit(limit)
            .toArray()
        // Empty fallback: archive page renders EmptyState + subscribe form when 0.
        return c.json({ ok: true, issues })
    } catch (err) {
        apiLogger.error('Newsletter issues fetch error', {
            error: err instanceof Error ? err.message : 'Unknown error',
        })
        return c.json({ error: 'server_error' }, 500)
    }
})

router.get('/newsletter/issues/:slug', async (c) => {
    const slug = (c.req.param('slug') ?? '').trim()
    if (!slug) {
        return c.json({ error: 'not_found' }, 404)
    }
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const db = getDb()
    try {
        const issue = await db.collection('newsletter_issues').findOne({ slug })
        if (!issue) {
            return c.json({ error: 'not_found' }, 404)
        }
        return c.json({ ok: true, issue })
    } catch (err) {
        apiLogger.error('Newsletter issue fetch error', {
            slug,
            error: err instanceof Error ? err.message : 'Unknown error',
        })
        return c.json({ error: 'server_error' }, 500)
    }
})

export default router
