import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { getClientAddress } from '../utils/request'
import { apiLogger } from '../utils/logger'
import {
    signMakerSession,
    verifyMakerAuthSession,
    verifyMakerSession,
    type MakerSession
} from '../utils/maker-session'
import {
    normalizeUrl,
    slugify,
    TAGLINE_MAX_LENGTH,
} from '../utils/submit'
import { nextMondays } from '../utils/vote-rules'
import { isApprovedClaim } from '../utils/votes'
import { normalizeDomain } from '../utils/verify-checks'
import {
    MAKER_HANDLE_RE,
    hasMakerAccount,
    isHandleTaken,
    isSessionCurrent,
    isListingKeyVoid,
    makerHandleKey,
} from '../utils/maker-handle'

export interface SubmitCollection {
    findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
    insertOne(doc: Record<string, unknown>): Promise<unknown>
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<unknown>
}

export interface SubmitDb {
    collection(name: string): SubmitCollection
}

export interface SubmitDeps {
    db?: () => Promise<SubmitDb>
    secret?: () => string
    now?: () => Date
}

async function defaultDb(): Promise<SubmitDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as SubmitDb
}

const MAX_TOPICS = 5
const MAX_TOPIC_LENGTH = 48
const MAX_NAME_LENGTH = 120
const MAX_HANDLE_LENGTH = 65
const MAX_STORY_LENGTH = 5000

const topicSchema = z.string().trim().min(1).max(MAX_TOPIC_LENGTH)

const submitSchema = z.object({
    url: z.string().trim().min(1).max(2048),
    name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
    tagline: z.string().trim().min(1).max(TAGLINE_MAX_LENGTH),
    topics: z.array(topicSchema).max(MAX_TOPICS).default([]),
    makerHandle: z.string().trim().max(MAX_HANDLE_LENGTH)
        .transform((value) => value.replace(/^@+/, ''))
        .pipe(z.string().regex(MAKER_HANDLE_RE)),
    story: z.string().trim().max(MAX_STORY_LENGTH).optional(),
    // Checked against actual Mondays below so every bad slot has one public error.
    slotDate: z.unknown().optional()
})

const patchSchema = z
    .object({
        name: z.string().trim().min(1).max(MAX_NAME_LENGTH).optional(),
        tagline: z.string().trim().min(1).max(TAGLINE_MAX_LENGTH).optional(),
        topics: z.array(topicSchema).max(MAX_TOPICS).optional(),
        story: z.string().trim().max(MAX_STORY_LENGTH).optional()
    })
    .refine((obj) => Object.keys(obj).length > 0, { message: 'empty_patch' })

// A maker session is minted when a listing is submitted and is scoped to that
// one listing. PATCH requires it, so a listing can only be edited by the maker
// who submitted it. The admin review queue keeps its own route and its own
// admin token (routes/admin.ts), so this does not touch editorial review.
export function makerSessionSecret(env: {
    MAKER_SESSION_SECRET?: string
    ADMIN_JWT_SECRET: string
}): string {
    return env.MAKER_SESSION_SECRET ?? env.ADMIN_JWT_SECRET
}

// Reads the bearer token from the Authorization header.
export function extractBearerToken(header: string | undefined | null): string | null {
    if (!header) return null
    const match = /^Bearer\s+(.+)$/i.exec(header.trim())
    return match ? match[1].trim() : null
}

export type PatchAuthorization =
    | { ok: true; session: MakerSession }
    | { ok: false; status: 401 | 403; error: 'unauthorized' | 'forbidden' }

// Owner-scoped check: the session must belong to THIS submission. A valid
// session for someone else's listing is a 403, not a 401 — the caller proved
// who they are, they are just not the owner of this listing.
export function authorizeSubmissionPatch(input: {
    token: string | null
    session: MakerSession | null
    doc: { slug: string; makerHandle: string }
}): PatchAuthorization {
    if (!input.token || !input.session) {
        return { ok: false, status: 401, error: 'unauthorized' }
    }
    if (input.session.slug !== input.doc.slug) {
        return { ok: false, status: 403, error: 'forbidden' }
    }
    if (input.session.makerHandle !== input.doc.makerHandle) {
        return { ok: false, status: 403, error: 'forbidden' }
    }
    return { ok: true, session: input.session }
}

// Local in-memory rate limit state (mirrors waitlist.ts fallback)
type LocalRateEntry = { count: number; expiresAt: number }
const WINDOW = 60 * 1000 // 1 minute
const MAX_PER_WINDOW = 10
const MAX_TRACKED_IPS = 1000

function pruneRecent(recent: Map<string, LocalRateEntry>, now: number) {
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

function checkRateLimit(
    recent: Map<string, LocalRateEntry>,
    c: { header: (k: string, v: string) => void },
    ip: string
): boolean {
    const now = Date.now()
    pruneRecent(recent, now)
    const entry = recent.get(ip)
    let result: { allowed: boolean; remaining: number; resetAt: number }
    if (!entry || entry.expiresAt <= now) {
        result = { allowed: true, remaining: MAX_PER_WINDOW - 1, resetAt: now + WINDOW }
        recent.set(ip, { count: 1, expiresAt: now + WINDOW })
    } else {
        entry.count += 1
        result = {
            allowed: entry.count <= MAX_PER_WINDOW,
            remaining: Math.max(0, MAX_PER_WINDOW - entry.count),
            resetAt: entry.expiresAt
        }
    }
    c.header('X-RateLimit-Limit', String(MAX_PER_WINDOW))
    c.header('X-RateLimit-Remaining', String(result.remaining))
    c.header('X-RateLimit-Reset', String(result.resetAt))
    return result.allowed
}

function publicView(doc: {
    slug: string
    name: string
    tagline: string
    topics: string[]
    makerHandle: string
    slotDate: string
    status: string
    url: string
}) {
    return {
        slug: doc.slug,
        name: doc.name,
        tagline: doc.tagline,
        topics: doc.topics,
        makerHandle: doc.makerHandle,
        slotDate: doc.slotDate,
        status: doc.status,
        url: doc.url
    }
}

/**
 * Who may read a submission and what they see.
 *
 * An approved listing is public. Anything else (queued, changes_requested, rejected) is a pitch
 * in progress: slugs are guessable (slugify(name), then -2, -3), so a stranger who guesses one
 * must get the same 404 as a missing listing — otherwise an unannounced pitch, its tagline and
 * its reserved day leak before the maker ever sees them live. The maker holding this listing's
 * session sees it, and sees the story, which nobody else gets.
 */
export function submissionVisibility(
    doc: { slug: string; makerHandle: string; status: string },
    session: { slug: string; makerHandle: string } | null
): { visible: boolean; story: boolean } {
    const owner = Boolean(session && session.slug === doc.slug && session.makerHandle === doc.makerHandle)
    if (owner) return { visible: true, story: true }
    if (doc.status === 'approved') return { visible: true, story: false }
    return { visible: false, story: false }
}

export function createSubmitRouter(deps: SubmitDeps = {}): Hono {
    const router = new Hono()
    const recent = new Map<string, LocalRateEntry>()
    const resolveDb = deps.db ?? defaultDb
    const resolveSecret = deps.secret ?? (() => makerSessionSecret(validateEnv()))
    const currentTime = deps.now ?? (() => new Date())

    router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

    router.post('/submit', async (c) => {
        const body = await c.req.json().catch(() => null)
        const parsed = submitSchema.safeParse(body)
        if (!parsed.success) {
            apiLogger.debug('Invalid submit payload', { errors: parsed.error.format() })
            return c.json({ error: 'invalid_request' }, 400)
        }

        // Free launches have no capacity limit: every maker may pick any of the next eight Mondays.
        const mondays = nextMondays(currentTime(), 8).map((day) => day.toISOString().slice(0, 10))
        const requestedSlot = parsed.data.slotDate
        if (requestedSlot !== undefined && (typeof requestedSlot !== 'string' || !mondays.includes(requestedSlot))) {
            return c.json({ error: 'invalid_slot' }, 400)
        }
        const slotDate = typeof requestedSlot === 'string' ? requestedSlot : mondays[0]!

        const ip = getClientAddress(c)
        if (!checkRateLimit(recent, c, ip)) {
            apiLogger.warn('Rate limit exceeded (in-memory)', { ip, endpoint: 'submit' })
            return c.json({ error: 'rate_limited' }, 429)
        }

        let normalized: string
        try {
            normalized = normalizeUrl(parsed.data.url)
        } catch {
            return c.json({ error: 'invalid_url' }, 400)
        }

        const secret = resolveSecret()
        const db = await resolveDb()

        try {
            // Authenticate before duplicate handling so a verified owner can replace a squatting pitch.
            const bearer = c.req.header('Authorization')
            const token = extractBearerToken(bearer)
            const signedIn = token ? await verifyMakerAuthSession(token, secret) : null
            if (bearer !== undefined && (!signedIn || !(await isSessionCurrent(db, signedIn)))) {
                return c.json({ error: 'unauthorized' }, 401)
            }
            const ownerIdentity = signedIn
                ? {
                      voterHandle: makerHandleKey(signedIn.makerHandle),
                      makerId: signedIn.makerId,
                      email: signedIn.email
                  }
                : null
            const approvedOwner = ownerIdentity
                ? await db.collection('claims').findOne({
                      status: 'approved',
                      $or: [{ makerId: ownerIdentity.makerId }, { ownerEmail: ownerIdentity.email }],
                      domain: normalizeDomain(normalized)
                  })
                : null
            const verifiedOwner = Boolean(
                ownerIdentity && approvedOwner && isApprovedClaim(approvedOwner, ownerIdentity)
            )
            const existing = await db.collection('submissions').findOne({
                urlNormalized: normalized.toLowerCase(),
                status: { $in: ['queued', 'changes_requested', 'approved'] }
            })
            // Rejected pitches release their address. Only a verified owner may replace a live one.
            if (existing && (existing.status === 'approved' || !verifiedOwner)) {
                return c.json({ error: 'already_submitted' }, 409)
            }

            // Reserve a permanent slug (never changes after this — SEO URL from day one).
            const base = slugify(parsed.data.name) || 'launch'
            let slug = base
            for (let attempt = 2; ; attempt++) {
                const clash = await db.collection('submissions').findOne({ slug })
                if (!clash) {
                    break
                }
                slug = `${base}-${attempt}`
            }

            const ownsHandle =
                signedIn !== null && makerHandleKey(signedIn.makerHandle) === makerHandleKey(parsed.data.makerHandle)
            if (!ownsHandle && (await hasMakerAccount(db, parsed.data.makerHandle))) {
                return c.json({ error: 'handle_owned' }, 403)
            }
            const handleTaken = !ownsHandle && (await isHandleTaken(db, parsed.data.makerHandle))

            const now = new Date()
            if (existing) {
                const replaced = (await db.collection('submissions').updateOne(
                    { slug: existing.slug, status: { $in: ['queued', 'changes_requested'] } },
                    {
                        $set: {
                            status: 'rejected',
                            reviewReason: 'replaced by the verified owner',
                            updatedAt: now
                        }
                    }
                )) as { matchedCount?: number }
                // An approval that landed after the read always wins.
                if (replaced.matchedCount === 0) {
                    return c.json({ error: 'already_submitted' }, 409)
                }
            }
            await db.collection('submissions').insertOne({
                url: normalized,
                urlNormalized: normalized.toLowerCase(),
                name: parsed.data.name,
                slug,
                tagline: parsed.data.tagline,
                topics: parsed.data.topics,
                makerHandle: parsed.data.makerHandle,
                story: parsed.data.story ?? '',
                // The admin queue shows this: nobody proved the handle is theirs.
                ...(handleTaken ? { handleUnproven: true } : {}),
                // So this account cannot vote for it, whatever handle it was sent in under.
                ...(signedIn ? { submittedBy: signedIn.makerId } : {}),
                status: 'queued',
                slotDate,
                createdAt: now,
                updatedAt: now
            })

            apiLogger.info('Submission queued', { slug, slotDate, ip })

            // The listing key is handed to the maker, not stored. It is issued only for a free
            // handle or the signed-in owner: otherwise the listing is queued without a key.
            const result = { slug, slotDate, url: `/launches/${slug}` }
            if (handleTaken) {
                return c.json(result, 201)
            }
            const editToken = await signMakerSession(
                { slug, makerHandle: parsed.data.makerHandle },
                secret
            )

            return c.json({ ...result, editToken }, 201)
        } catch (err: unknown) {
            if (err && typeof err === 'object' && 'code' in err && err.code === 11000) {
                return c.json({ error: 'already_submitted' }, 409)
            }
            apiLogger.error('Submit failed', {
                error: err instanceof Error ? err.message : 'Unknown error'
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    // So the form can say, before anything is sent, that a handle is already someone's.
    router.get('/submit/handle/:handle', async (c) => {
        if (!checkRateLimit(recent, c, getClientAddress(c))) {
            return c.json({ error: 'rate_limited' }, 429)
        }
        const handle = (c.req.param('handle') ?? '').trim()
        try {
            const db = await resolveDb()
            const account = await hasMakerAccount(db, handle)
            return c.json({ account, taken: account || (await isHandleTaken(db, handle)) })
        } catch (err) {
            apiLogger.error('Handle check failed', { error: err instanceof Error ? err.message : 'Unknown error' })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    router.get('/submissions/:slug', async (c) => {
        const slug = c.req.param('slug')
        const secret = resolveSecret()
        const db = await resolveDb()
        try {
            const doc = await db.collection('submissions').findOne({ slug })
            if (!doc) {
                return c.json({ error: 'not_found' }, 404)
            }
            const token = extractBearerToken(c.req.header('Authorization'))
            const session = token ? await verifyMakerSession(token, secret) : null
            // A pitch in progress is invisible to a guessed slug: the same 404 as a
            // missing listing, so the unannounced name, tagline and reserved day never
            // leak. The maker session for this listing is what unlocks it, and only
            // that session gets the story.
            const visibility = submissionVisibility(
                { slug: String(doc.slug), makerHandle: String(doc.makerHandle), status: String(doc.status) },
                session && (await isListingKeyVoid(db, doc)) ? null : session
            )
            if (!visibility.visible) {
                return c.json({ error: 'not_found' }, 404)
            }
            const view = publicView({
                slug: String(doc.slug),
                name: String(doc.name),
                tagline: String(doc.tagline),
                topics: Array.isArray(doc.topics) ? doc.topics.map(String) : [],
                makerHandle: String(doc.makerHandle),
                slotDate: String(doc.slotDate),
                status: String(doc.status),
                url: String(doc.url)
            })
            if (visibility.story) {
                return c.json({
                    ...view,
                    story: String(doc.story ?? ''),
                    ...(doc.status === 'changes_requested'
                        ? { reviewReason: String(doc.reviewReason ?? '') }
                        : {})
                })
            }
            return c.json(view)
        } catch (err) {
            apiLogger.error('Submission fetch failed', {
                error: err instanceof Error ? err.message : 'Unknown error'
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    router.patch('/submissions/:slug', async (c) => {
        const slug = c.req.param('slug')
        const body = await c.req.json().catch(() => null)
        const parsed = patchSchema.safeParse(body)
        if (!parsed.success) {
            return c.json({ error: 'invalid_request' }, 400)
        }

        const ip = getClientAddress(c)
        if (!checkRateLimit(recent, c, ip)) {
            apiLogger.warn('Rate limit exceeded (in-memory)', { ip, endpoint: 'submission-patch' })
            return c.json({ error: 'rate_limited' }, 429)
        }

        const secret = resolveSecret()

        // Authenticate BEFORE any database work: an unauthenticated caller gets a
        // 401 without the request ever reaching Mongo.
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerSession(token, secret) : null
        if (!token || !session) {
            apiLogger.warn('Submission patch without a valid maker session', { ip, slug })
            return c.json({ error: 'unauthorized' }, 401)
        }

        const db = await resolveDb()

        try {
            const doc = await db.collection('submissions').findOne({ slug })
            if (!doc) {
                return c.json({ error: 'not_found' }, 404)
            }
            const authz = authorizeSubmissionPatch({
                token,
                session,
                doc: { slug: String(doc.slug), makerHandle: String(doc.makerHandle) }
            })
            if (!authz.ok) {
                apiLogger.warn('Submission patch by a non-owner maker session', { ip, slug })
                return c.json({ error: authz.error }, authz.status)
            }
            if (await isListingKeyVoid(db, doc)) {
                apiLogger.warn('Submission patch with a key from before the handle moved', { ip, slug })
                return c.json({ error: 'forbidden' }, 403)
            }
            if (doc.status !== 'queued' && doc.status !== 'changes_requested') {
                return c.json({ error: 'locked' }, 409)
            }
            const revising = doc.status === 'changes_requested'
            const update: Record<string, unknown> = {
                updatedAt: new Date(),
                ...(revising ? { status: 'queued' } : {})
            }
            if (parsed.data.name !== undefined) {
                update.name = parsed.data.name
            }
            if (parsed.data.tagline !== undefined) {
                update.tagline = parsed.data.tagline
            }
            if (parsed.data.topics !== undefined) {
                update.topics = parsed.data.topics
            }
            if (parsed.data.story !== undefined) {
                update.story = parsed.data.story
            }
            // Only while it still waits: an approval that landed meanwhile is not taken back.
            await db.collection('submissions').updateOne(
                { slug, status: doc.status },
                { $set: update, ...(revising ? { $unset: { reviewReason: '' } } : {}) }
            )
            const next = await db.collection('submissions').findOne({ slug })
            if (!next) {
                return c.json({ error: 'server_error' }, 500)
            }
            return c.json(
                publicView({
                    slug: String(next.slug),
                    name: String(next.name),
                    tagline: String(next.tagline),
                    topics: Array.isArray(next.topics) ? next.topics.map(String) : [],
                    makerHandle: String(next.makerHandle),
                    slotDate: String(next.slotDate),
                    status: String(next.status),
                    url: String(next.url)
                })
            )
        } catch (err) {
            apiLogger.error('Submission patch failed', {
                error: err instanceof Error ? err.message : 'Unknown error'
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    return router
}

export default createSubmitRouter()
