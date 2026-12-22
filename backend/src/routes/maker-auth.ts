/**
 * Maker sign-in by emailed link:
 * - `POST /api/auth/maker/request` mails a single-use link for an email and handle.
 * - `POST /api/auth/maker/verify` exchanges the link's token for a maker sign-in.
 *
 * Only the SHA-256 of a link token is stored, and neither tokens nor sessions are logged.
 */
import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import crypto from 'node:crypto'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { getClientAddress } from '../utils/request'
import { apiLogger } from '../utils/logger'
import {
    getSiteBase,
    sendMakerMagicLinkEmail,
    sendMakerSignInNotice,
    type MakerSignInNotice,
    type NewsletterEmailResult,
} from '../utils/email'
import { signMakerAuthSession, verifyMakerAuthSession, verifyMakerProof } from '../utils/maker-session'
import { extractBearerToken, makerSessionSecret } from './submit'
import {
    MAKERS_COLLECTION,
    MAKER_CHALLENGES_COLLECTION,
    MAKER_HANDLE_RE,
    MAKER_MAIL_SLOTS_COLLECTION,
    ensureMakerIndexes,
    isSessionCurrent,
    makerHandleKey,
    mayRegisterHandle,
    type ListingProof,
} from '../utils/maker-handle'

export { MAKER_CHALLENGES_COLLECTION }
export const MAGIC_LINK_TTL_MS = 15 * 60 * 1000 // 15 minutes
/** One link per address per minute, so the form cannot be used to flood an inbox. */
export const MAGIC_LINK_COOLDOWN_MS = 60 * 1000
const MAILS_PER_ADDRESS_PER_DAY = 5
/** Below the mail plan's 100 a day, so sign-in cannot use up every other email. */
const MAILS_PER_DAY = 60
/** So one visitor cannot use up another maker's five, or everyone's sixty. */
const MAILS_PER_VISITOR_ADDRESS_PER_DAY = 3
const MAILS_PER_VISITOR_PER_DAY = 10
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_LISTING_KEYS = 20

const MAGIC_TOKEN_RE = /^[0-9a-f]{64}$/
const EMAIL_MAX_LENGTH = 254

const requestSchema = z.object({
    email: z.string().trim().email().max(EMAIL_MAX_LENGTH),
    makerHandle: z.string().trim().min(1).max(64).regex(MAKER_HANDLE_RE, 'invalid_handle').optional(),
    listingKeys: z.array(z.string().max(2048)).max(MAX_LISTING_KEYS).default([]),
})

const verifySchema = z.object({
    token: z.string().trim().regex(MAGIC_TOKEN_RE, 'invalid_token'),
})

export type MakerDoc = {
    makerId: string
    handle: string
    normalizedHandle: string
    email: string
    verifiedAt: Date
    createdAt: Date
    updatedAt: Date
}

export type MakerChallengeDoc = {
    tokenHash: string
    email: string
    handle: string
    normalizedHandle: string
    proofs: ListingProof[]
    expiresAt: Date
    usedAt: Date | null
    createdAt: Date
}

export interface MakerAuthCollection {
    findOne(
        filter: Record<string, unknown>,
        options?: { sort: Record<string, 1 | -1> }
    ): Promise<Record<string, unknown> | null>
    insertOne(doc: Record<string, unknown>): Promise<unknown>
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
        options?: { upsert: boolean }
    ): Promise<{ matchedCount?: number; modifiedCount?: number }>
}

export interface MakerAuthDb {
    collection(name: string): MakerAuthCollection
}

export interface MakerAuthDeps {
    db?: () => Promise<MakerAuthDb>
    secret?: () => string
    sendMagicLink?: (email: string, verifyUrl: string, handle: string) => Promise<NewsletterEmailResult>
    sendNotice?: (email: string, notice: MakerSignInNotice) => Promise<NewsletterEmailResult>
    now?: () => Date
}

/**
 * Takes one mail slot, or says there is none. The unique index on `key` makes it atomic: when the
 * row exists and the filter refuses it, the upsert cannot insert a second one.
 */
async function takeSlot(
    slots: MakerAuthCollection,
    filter: Record<string, unknown>,
    update: Record<string, unknown>
): Promise<boolean> {
    try {
        await slots.updateOne(filter, update, { upsert: true })
        return true
    } catch (err) {
        if (isDuplicateKeyError(err)) return false
        throw err
    }
}

/** One IPv6 customer holds a whole /64, so the /64 is the visitor. */
function visitorNetwork(ip: string): string {
    if (!ip.includes(':')) return ip
    // An IPv4 address written as IPv6 is still that one address.
    if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1)
    const [head, tail] = ip.toLowerCase().split('::')
    const front = head ? head.split(':') : []
    const back = tail ? tail.split(':') : []
    const groups = [...front, ...Array(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back]
    return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, '')).join(':')
}

async function mayMail(db: MakerAuthDb, email: string, at: Date, visitor: string | null): Promise<boolean> {
    const slots = db.collection(MAKER_MAIL_SLOTS_COLLECTION)
    const expiresAt = new Date(at.getTime() + DAY_MS)
    const day = at.toISOString().slice(0, 10)
    const withinDay = async (caps: Array<[string, number]>) => {
        for (const [key, cap] of caps) {
            if (!(await takeSlot(slots, { key, count: { $lt: cap } }, { $inc: { count: 1 }, $set: { expiresAt } }))) {
                return false
            }
        }
        return true
    }
    // The minute's slot comes first, so a request it refuses is counted against nobody.
    const gap = await takeSlot(
        slots,
        { key: `gap:${email}`, at: { $lte: new Date(at.getTime() - MAGIC_LINK_COOLDOWN_MS) } },
        { $set: { at, expiresAt } }
    )
    if (!gap) return false
    if (visitor && !(await withinDay([
        [`day:${day}:${visitor}:${email}`, MAILS_PER_VISITOR_ADDRESS_PER_DAY],
        [`day:${day}:${visitor}`, MAILS_PER_VISITOR_PER_DAY],
    ]))) {
        // A capped visitor must not hold the minute's slot against the address's owner.
        await slots.updateOne({ key: `gap:${email}` }, { $set: { at: new Date(0) } })
        return false
    }
    return withinDay([[`day:${day}:${email}`, MAILS_PER_ADDRESS_PER_DAY], [`day:${day}`, MAILS_PER_DAY]])
}

export function normalizeMakerEmail(email: string): string {
    return email.trim().toLowerCase()
}

export function hashMagicToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex')
}

function isDuplicateKeyError(err: unknown): boolean {
    return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 11000
}

async function defaultDb(): Promise<MakerAuthDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as MakerAuthDb
}

function defaultSecret(): string {
    return makerSessionSecret(validateEnv())
}

export function createMakerAuthRouter(deps: MakerAuthDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const resolveSecret = deps.secret ?? defaultSecret
    const sendMagicLink = deps.sendMagicLink ?? sendMakerMagicLinkEmail
    const sendNotice = deps.sendNotice ?? sendMakerSignInNotice
    const now = deps.now ?? (() => new Date())

    type LocalRateEntry = { count: number; expiresAt: number }
    // Asking for a link and using one are counted apart, so a burst of requests cannot stop a sign-in.
    const requests = new Map<string, LocalRateEntry>()
    const verifications = new Map<string, LocalRateEntry>()
    const WINDOW = 60 * 1000
    const MAX_PER_WINDOW = 10
    const MAX_TRACKED_IPS = 1000

    router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

    function pruneRecent(recent: Map<string, LocalRateEntry>, timestamp: number) {
        for (const [ip, entry] of recent) {
            if (entry.expiresAt <= timestamp) {
                recent.delete(ip)
            }
        }
        if (recent.size <= MAX_TRACKED_IPS) return
        const entries = Array.from(recent.entries()).sort((a, b) => a[1].expiresAt - b[1].expiresAt)
        for (const [ip] of entries) {
            recent.delete(ip)
            if (recent.size <= MAX_TRACKED_IPS) break
        }
    }

    function checkRateLimit(
        recent: Map<string, LocalRateEntry>,
        c: { header: (k: string, v: string) => void },
        ip: string
    ): boolean {
        const timestamp = now().getTime()
        pruneRecent(recent, timestamp)
        const entry = recent.get(ip)
        let allowed = true
        let remaining = MAX_PER_WINDOW - 1
        let resetAt = timestamp + WINDOW
        if (!entry || entry.expiresAt <= timestamp) {
            recent.set(ip, { count: 1, expiresAt: resetAt })
        } else {
            entry.count += 1
            allowed = entry.count <= MAX_PER_WINDOW
            remaining = Math.max(0, MAX_PER_WINDOW - entry.count)
            resetAt = entry.expiresAt
        }
        c.header('X-RateLimit-Limit', String(MAX_PER_WINDOW))
        c.header('X-RateLimit-Remaining', String(remaining))
        c.header('X-RateLimit-Reset', String(resetAt))
        return allowed
    }

    router.post('/auth/maker/request', async (c) => {
        const ip = getClientAddress(c)
        if (!checkRateLimit(requests, c, ip)) {
            apiLogger.warn('Rate limit exceeded (in-memory)', { ip, endpoint: 'maker-auth-request' })
            return c.json({ ok: false, error: 'rate_limited' }, 429)
        }

        const body = await c.req.json().catch(() => null)
        const parsed = requestSchema.safeParse(body)
        if (!parsed.success) {
            return c.json({ ok: false, error: 'invalid_request' }, 400)
        }

        const email = normalizeMakerEmail(parsed.data.email)
        const requestedHandle = parsed.data.makerHandle?.trim()

        try {
            const db = await resolveDb()
            if (!(await ensureMakerIndexes(db))) {
                apiLogger.error('Sign-in refused: a unique index is missing')
                return c.json({ ok: false, error: 'signin_unavailable' }, 503)
            }
            // With no proxy setting every visitor reads as 'shared': a visitor cap would then be a cap on all.
            const visitor = ip === 'shared'
                ? null
                : crypto.createHmac('sha256', resolveSecret()).update(visitorNetwork(ip)).digest('hex')
            if (!(await mayMail(db, email, now(), visitor))) {
                return c.json({ ok: false, error: 'rate_limited' }, 429)
            }
            const makers = db.collection(MAKERS_COLLECTION)
            const challenges = db.collection(MAKER_CHALLENGES_COLLECTION)

            const existingByEmail = await makers.findOne({ email })
            const handle = String(existingByEmail?.handle ?? requestedHandle ?? '')
            const proofs: ListingProof[] = []
            // Every address gets the same answer and one mail. What differs is inside the mail,
            // which only the owner of the address reads.
            let notice: MakerSignInNotice | null = null

            if (!existingByEmail) {
                if (!requestedHandle) {
                    notice = 'handle_required'
                } else {
                    const secret = resolveSecret()
                    for (const key of parsed.data.listingKeys) {
                        const session = await verifyMakerProof(key, secret)
                        if (session) proofs.push(session)
                    }
                    const taken = await makers.findOne({ normalizedHandle: makerHandleKey(handle) })
                    if (taken || !(await mayRegisterHandle(db, { handle, email, proofs }))) {
                        notice = 'handle_taken'
                    }
                }
            }
            if (notice) {
                const sent = await sendNotice(email, notice)
                return c.json({ ok: true, emailSent: sent.ok })
            }
            const normalizedHandle = makerHandleKey(handle)

            const rawToken = crypto.randomBytes(32).toString('hex')
            const tokenHash = hashMagicToken(rawToken)
            const issuedAt = now()
            const expiresAt = new Date(issuedAt.getTime() + MAGIC_LINK_TTL_MS)

            const challenge: MakerChallengeDoc = {
                tokenHash,
                email,
                handle,
                normalizedHandle,
                proofs,
                expiresAt,
                usedAt: null,
                createdAt: issuedAt,
            }

            await challenges.insertOne(challenge)

            const verifyUrl = `${getSiteBase()}/account/signin#token=${rawToken}&handle=${encodeURIComponent(handle)}`
            const emailResult = await sendMagicLink(email, verifyUrl, handle)

            apiLogger.info('Maker magic link requested', {
                normalizedHandle,
                emailSent: emailResult.ok,
            })

            return c.json({ ok: true, emailSent: emailResult.ok })
        } catch (err) {
            apiLogger.error('Maker magic link request failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
            })
            return c.json({ ok: false, error: 'server_error' }, 500)
        }
    })

    router.post('/auth/maker/verify', async (c) => {
        const ip = getClientAddress(c)
        if (!checkRateLimit(verifications, c, ip)) {
            apiLogger.warn('Rate limit exceeded (in-memory)', { ip, endpoint: 'maker-auth-verify' })
            return c.json({ ok: false, error: 'rate_limited' }, 429)
        }

        const body = await c.req.json().catch(() => null)
        const parsed = verifySchema.safeParse(body)
        if (!parsed.success) {
            return c.json({ ok: false, error: 'invalid_request' }, 400)
        }

        const tokenHash = hashMagicToken(parsed.data.token)
        const current = now()

        try {
            const db = await resolveDb()
            if (!(await ensureMakerIndexes(db))) {
                apiLogger.error('Sign-in refused: a unique index is missing')
                return c.json({ ok: false, error: 'signin_unavailable' }, 503)
            }
            const challenges = db.collection(MAKER_CHALLENGES_COLLECTION)
            const challenge = await challenges.findOne({ tokenHash })

            if (!challenge) {
                return c.json({ ok: false, error: 'invalid_or_expired_token' }, 401)
            }
            if (challenge.usedAt !== null && challenge.usedAt !== undefined) {
                return c.json({ ok: false, error: 'invalid_or_expired_token' }, 401)
            }
            const expiresAt = challenge.expiresAt instanceof Date
                ? challenge.expiresAt
                : new Date(String(challenge.expiresAt ?? 0))
            if (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= current.getTime()) {
                return c.json({ ok: false, error: 'invalid_or_expired_token' }, 401)
            }

            // Atomically consume the single-use challenge so concurrent replays cannot both mint.
            const consumed = await challenges.updateOne(
                { tokenHash, usedAt: null },
                { $set: { usedAt: current } }
            )
            if (consumed.modifiedCount !== 1) {
                return c.json({ ok: false, error: 'invalid_or_expired_token' }, 401)
            }

            const email = normalizeMakerEmail(String(challenge.email ?? ''))
            const handle = String(challenge.handle ?? '').trim()
            const normalizedHandle = makerHandleKey(String(challenge.normalizedHandle ?? handle))
            if (!email || !handle || !normalizedHandle) {
                return c.json({ ok: false, error: 'invalid_or_expired_token' }, 401)
            }

            const makers = db.collection(MAKERS_COLLECTION)
            let maker = await makers.findOne({ email })

            if (maker) {
                if (String(maker.normalizedHandle ?? '') !== normalizedHandle) {
                    return c.json({ ok: false, error: 'handle_taken' }, 409)
                }
            } else {
                // Asked again now: a claim may have been approved since the link was sent.
                const proofs = Array.isArray(challenge.proofs) ? (challenge.proofs as ListingProof[]) : []
                const conflict = await makers.findOne({ normalizedHandle })
                if (conflict || !(await mayRegisterHandle(db, { handle, email, proofs }))) {
                    return c.json({ ok: false, error: 'handle_taken' }, 409)
                }
                const newMaker: MakerDoc = {
                    makerId: crypto.randomBytes(12).toString('hex'),
                    handle,
                    normalizedHandle,
                    email,
                    verifiedAt: current,
                    createdAt: current,
                    updatedAt: current,
                }
                try {
                    await makers.insertOne(newMaker)
                    maker = newMaker
                } catch (err) {
                    if (isDuplicateKeyError(err)) {
                        return c.json({ ok: false, error: 'handle_taken' }, 409)
                    }
                    throw err
                }
            }

            const makerId = String(maker.makerId)
            const makerHandle = String(maker.handle)
            const makerEmail = String(maker.email)

            const token = await signMakerAuthSession(
                { makerId, makerHandle, email: makerEmail, version: Number(maker.sessionVersion ?? 0) },
                resolveSecret()
            )

            apiLogger.info('Maker session verified', { makerId, normalizedHandle })

            return c.json({
                ok: true,
                token,
                maker: {
                    makerId,
                    makerHandle,
                    email: makerEmail,
                },
            })
        } catch (err) {
            apiLogger.error('Maker verify failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
            })
            return c.json({ ok: false, error: 'server_error' }, 500)
        }
    })

    router.post('/auth/maker/signout-all', async (c) => {
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerAuthSession(token, resolveSecret()) : null
        if (!session) {
            return c.json({ ok: false, error: 'unauthorized' }, 401)
        }
        try {
            const db = await resolveDb()
            if (!(await isSessionCurrent(db, session))) {
                return c.json({ ok: false, error: 'unauthorized' }, 401)
            }
            await db.collection(MAKERS_COLLECTION).updateOne(
                { makerId: session.makerId },
                { $inc: { sessionVersion: 1 }, $set: { updatedAt: now() } }
            )
            return c.json({ ok: true })
        } catch (err) {
            apiLogger.error('Maker sign-out failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
            })
            return c.json({ ok: false, error: 'server_error' }, 500)
        }
    })

    return router
}

export default createMakerAuthRouter()
