import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import crypto from 'node:crypto'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { checkRateLimit, routesUseRedis, setRateLimitHeaders } from '../utils/rate-limit'
import { getClientAddress } from '../utils/request'
import { ensureMakerIndexes } from '../utils/maker-handle'
import { mayMailInbox } from '../utils/maker-limits'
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

export interface RetryNewsletterUnsubscribeDb {
    collection(name: string): unknown
}

type UnsubscribeRows = {
    findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
    deleteOne(filter: Record<string, unknown>): Promise<unknown>
}

/** A saved suppression mark is not proof that the earlier subscriber-row delete finished. */
export async function retryNewsletterUnsubscribe(db: RetryNewsletterUnsubscribeDb, token: string): Promise<boolean> {
    const marks = db.collection('newsletter_unsubscribes') as UnsubscribeRows
    if (!(await marks.findOne({ emailHash: token }))) return false
    const subscribers = db.collection('newsletter_subscribers') as UnsubscribeRows
    await subscribers.deleteOne({ unsubscribeToken: token })
    return true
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
 * Which row a duplicate subscribe hit, for the 409 body (FSA-05c).
 *
 * Past the pending resend the row is left untouched either way, but the form
 * must not tell an unsubscribed reader they are on the list. Only confirmed
 * and unsubscribed are named: a pending row reaching the 409 (no confirm
 * token to resend to) and a failed lookup stay unnamed, and the form falls
 * back to neutral copy. An unsubscribed row is deliberately NOT flipped back
 * to pending here — this POST is unauthenticated, so it must not undo an
 * unsubscribe someone else requested; rejoining goes through hello@.
 */
export function duplicateSubscribeStatus(
    existing: NewsletterSubscriberDoc | null,
): 'confirmed' | 'unsubscribed' | null {
    if (!existing) return null
    if (existing.status === 'confirmed') return 'confirmed'
    if (existing.status === 'unsubscribed') return 'unsubscribed'
    return null
}

const MAX_PER_WINDOW = 10

router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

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

    const rateLimit = await checkRateLimit(`newsletter:${ip}`, MAX_PER_WINDOW, 60, routesUseRedis(env))
    setRateLimitHeaders(c, MAX_PER_WINDOW, rateLimit)
    if (!rateLimit.allowed) {
        apiLogger.warn('Rate limit exceeded', { ip, endpoint: 'newsletter-subscribe' })
        return c.json({ error: 'rate_limited' }, 429)
    }

    try {
        const email = parsed.data.email.trim().toLowerCase()
        const confirmToken = createConfirmToken()
        const unsubscribeToken = createUnsubscribeToken(email, getNewsletterUnsubSecret())
        const suppressed = await db.collection('newsletter_unsubscribes').findOne({ emailHash: unsubscribeToken })
        if (suppressed) {
            apiLogger.debug('Newsletter subscribe refused: address previously unsubscribed')
            return c.json({ error: 'already_exists', status: 'unsubscribed' }, 409)
        }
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
            if (existing?.status === 'pending' && existing.confirmToken) {
                // Counted per receiver: the visitor limit above cannot protect one inbox from many visitors.
                const mayMail = (await ensureMakerIndexes(db)) && (await mayMailInbox(db, 'newsletter', existing.email).catch(() => false))
                if (!mayMail) return c.json({ error: 'rate_limited' }, 429)
            }
            const outcome = await resendPendingConfirmation(existing)
            if (outcome.resent) {
                return c.json({ ok: true, pending: true, resent: true, emailSent: outcome.emailSent })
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
        const suppressed = await db.collection('newsletter_unsubscribes').findOne({
            emailHash: createUnsubscribeToken(existing.email, getNewsletterUnsubSecret()),
        })
        if (suppressed) return c.json({ error: 'unsubscribed' }, 409)
        // The state is part of the atomic filter: an old link cannot revive an unsubscribed row.
        const result = await db.collection<NewsletterSubscriberDoc>('newsletter_subscribers').updateOne(
            { confirmToken: token, status: 'pending' },
            { $set: { status: 'confirmed', confirmedAt: new Date() } },
        )
        if (result.matchedCount !== 1) return c.json({ error: 'not_pending' }, 409)
        apiLogger.info('Newsletter subscription confirmed', { email: existing.email })
        return c.json({ ok: true })
    } catch (err) {
        apiLogger.error('Newsletter confirm error', {
            error: err instanceof Error ? err.message : 'Unknown error',
        })
        return c.json({ error: 'server_error' }, 500)
    }
})

router.get('/newsletter/unsubscribe', async (c) => {
    const token = (c.req.query('token') ?? '').trim()
    if (!token) {
        return c.json({ error: 'missing_token' }, 400)
    }
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const db = getDb()
    try {
        // No login required — the HMAC-signed token IS the credential.
        if (await retryNewsletterUnsubscribe(db, token)) {
            return c.json({ ok: true, already: true })
        }
        const existing = await db.collection<NewsletterSubscriberDoc>('newsletter_subscribers').findOne({ unsubscribeToken: token })
        if (!existing) {
            return c.json({ error: 'invalid_token' }, 404)
        }
        // Defense in depth: recompute HMAC so forged tokens never match even on lookup collision.
        const secret = getNewsletterUnsubSecret()
        if (!verifyUnsubscribeToken(existing.email, token, secret)) {
            apiLogger.warn('Newsletter unsubscribe token mismatch', { email: existing.email })
            return c.json({ error: 'invalid_token' }, 404)
        }
        // Removal, not a status mark: the subscriber row (with the address, IP and tokens)
        // is deleted. Only the keyed hash of the address is kept so the address is never
        // mailed again and a public re-subscribe cannot undo the unsubscribe.
        // The mark goes in first: a stop between the two writes then leaves the address
        // still blocked, never free to be added back.
        await db.collection('newsletter_unsubscribes').updateOne(
            { emailHash: token },
            { $setOnInsert: { emailHash: token, unsubscribedAt: new Date() } },
            { upsert: true },
        )
        await db.collection<NewsletterSubscriberDoc>('newsletter_subscribers').deleteOne({ unsubscribeToken: token })
        apiLogger.info('Newsletter unsubscribe', { source: 'newsletter' })
        return c.json({ ok: true })
    } catch (err) {
        apiLogger.error('Newsletter unsubscribe error', {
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

export default router
