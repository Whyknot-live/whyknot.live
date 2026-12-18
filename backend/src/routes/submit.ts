import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { getClientAddress } from '../utils/request'
import { apiLogger } from '../utils/logger'
import {
    signMakerSession,
    verifyMakerSession,
    type MakerSession
} from '../utils/maker-session'
import {
    normalizeUrl,
    slugify,
    TAGLINE_MAX_LENGTH,
    toSlotDateString,
    earliestSlotDate,
    findNextFreeSlot
} from '../utils/submit'

const router = new Hono()

const MAX_TOPICS = 5
const MAX_TOPIC_LENGTH = 48
const MAX_NAME_LENGTH = 120
const MAX_HANDLE_LENGTH = 64
const MAX_STORY_LENGTH = 5000
const MAX_EMAIL_LENGTH = 254

const topicSchema = z.string().trim().min(1).max(MAX_TOPIC_LENGTH)

const optionalEmailSchema = z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().trim().email().max(MAX_EMAIL_LENGTH).optional()
)

export const submitSchema = z.object({
    url: z.string().trim().min(1).max(2048),
    name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
    tagline: z.string().trim().min(1).max(TAGLINE_MAX_LENGTH),
    topics: z.array(topicSchema).max(MAX_TOPICS).default([]),
    makerHandle: z.string().trim().min(1).max(MAX_HANDLE_LENGTH),
    story: z.string().trim().max(MAX_STORY_LENGTH).optional(),
    makerEmail: optionalEmailSchema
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

function checkRateLimit(c: { header: (k: string, v: string) => void }, ip: string): boolean {
    const now = Date.now()
    pruneRecent(now)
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

async function slotCounts(db: ReturnType<typeof getDb>, fromDate: string): Promise<Record<string, number>> {
    const rows = await db
        .collection('submissions')
        .aggregate<{ _id: string; count: number }>([
            { $match: { slotDate: { $gte: fromDate } } },
            { $group: { _id: '$slotDate', count: { $sum: 1 } } }
        ])
        .toArray()
    const counts: Record<string, number> = {}
    for (const row of rows) {
        counts[row._id] = row.count
    }
    return counts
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

function normalizeReviewReason(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

function normalizeReviewedAt(value: unknown): string | null {
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return value.toISOString()
    }
    if (typeof value === 'string') {
        const trimmed = value.trim()
        return trimmed.length > 0 ? trimmed : null
    }
    return null
}

export function serializeSubmissionForCaller(
    doc: Record<string, unknown>,
    session: { slug: string; makerHandle: string } | null
) {
    const visibility = submissionVisibility(
        {
            slug: String(doc.slug),
            makerHandle: String(doc.makerHandle),
            status: String(doc.status)
        },
        session
    )
    if (!visibility.visible) return null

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
        return {
            ...view,
            story: String(doc.story ?? ''),
            reviewReason: normalizeReviewReason(doc.reviewReason),
            reviewedAt: normalizeReviewedAt(doc.reviewedAt)
        }
    }
    return view
}

export const EDITABLE_SUBMISSION_STATUSES = new Set(['queued', 'changes_requested'])

export type SubmissionPatchUpdate =
    | { ok: true; update: Record<string, unknown>; requeued: boolean }
    | { ok: false; status: 409; error: 'locked' }

export function buildSubmissionPatchUpdate(
    doc: { status: string; reviewReason?: unknown; reviewedAt?: unknown },
    patch: { name?: string; tagline?: string; topics?: string[]; story?: string },
    now: Date = new Date()
): SubmissionPatchUpdate {
    if (!EDITABLE_SUBMISSION_STATUSES.has(doc.status)) {
        return { ok: false, status: 409, error: 'locked' }
    }
    const update: Record<string, unknown> = { updatedAt: now }
    if (patch.name !== undefined) {
        update.name = patch.name
    }
    if (patch.tagline !== undefined) {
        update.tagline = patch.tagline
    }
    if (patch.topics !== undefined) {
        update.topics = patch.topics
    }
    if (patch.story !== undefined) {
        update.story = patch.story
    }
    const requeued = doc.status === 'changes_requested'
    if (requeued) {
        update.status = 'queued'
        update.resubmittedAt = now
        update.previousReviewReason = normalizeReviewReason(doc.reviewReason)
        update.previousReviewedAt = doc.reviewedAt ?? null
        update.reviewReason = null
        update.reviewedAt = null
    }
    return { ok: true, update, requeued }
}

router.post('/submit', async (c) => {
    const body = await c.req.json().catch(() => null)
    const parsed = submitSchema.safeParse(body)
    if (!parsed.success) {
        apiLogger.debug('Invalid submit payload', { errors: parsed.error.format() })
        return c.json({ error: 'invalid_request' }, 400)
    }

    const ip = getClientAddress(c)
    if (!checkRateLimit(c, ip)) {
        apiLogger.warn('Rate limit exceeded (in-memory)', { ip, endpoint: 'submit' })
        return c.json({ error: 'rate_limited' }, 429)
    }

    let normalized: string
    try {
        normalized = normalizeUrl(parsed.data.url)
    } catch {
        return c.json({ error: 'invalid_url' }, 400)
    }

    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const db = getDb()

    try {
        const existing = await db
            .collection('submissions')
            .findOne({ urlNormalized: normalized.toLowerCase() })
        if (existing) {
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

        // Auto-assign the next free launch day.
        const today = toSlotDateString(new Date())
        const counts = await slotCounts(db, today)
        const slotDate = findNextFreeSlot(counts, earliestSlotDate(), 90)
        if (!slotDate) {
            return c.json({ error: 'no_slots' }, 503)
        }

        const now = new Date()
        const makerEmail = parsed.data.makerEmail ? parsed.data.makerEmail.toLowerCase() : undefined
        await db.collection('submissions').insertOne({
            url: normalized,
            urlNormalized: normalized.toLowerCase(),
            name: parsed.data.name,
            slug,
            tagline: parsed.data.tagline,
            topics: parsed.data.topics,
            makerHandle: parsed.data.makerHandle,
            story: parsed.data.story ?? '',
            ...(makerEmail ? { makerEmail } : {}),
            status: 'queued',
            slotDate,
            createdAt: now,
            updatedAt: now
        })

        apiLogger.info('Submission queued', { slug, slotDate, ip })

        // The maker session is handed to the maker, not stored: it is the only
        // credential that can edit this listing later.
        const editToken = await signMakerSession(
            { slug, makerHandle: parsed.data.makerHandle },
            makerSessionSecret(env)
        )

        return c.json({ slug, slotDate, url: `/launches/${slug}`, editToken }, 201)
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

router.get('/submissions/:slug', async (c) => {
    const slug = c.req.param('slug')
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const db = getDb()
    try {
        const doc = await db.collection('submissions').findOne({ slug })
        if (!doc) {
            return c.json({ error: 'not_found' }, 404)
        }
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerSession(token, makerSessionSecret(env)) : null
        // A pitch in progress is invisible to a guessed slug: the same 404 as a
        // missing listing, so the unannounced name, tagline and reserved day never
        // leak. The maker session for this listing is what unlocks it, and only
        // that session gets the story.
        const payload = serializeSubmissionForCaller(doc, session)
        if (!payload) {
            return c.json({ error: 'not_found' }, 404)
        }
        return c.json(payload)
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
    if (!checkRateLimit(c, ip)) {
        apiLogger.warn('Rate limit exceeded (in-memory)', { ip, endpoint: 'submission-patch' })
        return c.json({ error: 'rate_limited' }, 429)
    }

    const env = validateEnv()

    // Authenticate BEFORE any database work: an unauthenticated caller gets a
    // 401 without the request ever reaching Mongo.
    const token = extractBearerToken(c.req.header('Authorization'))
    const session = token ? await verifyMakerSession(token, makerSessionSecret(env)) : null
    if (!token || !session) {
        apiLogger.warn('Submission patch without a valid maker session', { ip, slug })
        return c.json({ error: 'unauthorized' }, 401)
    }

    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const db = getDb()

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
        const patchPlan = buildSubmissionPatchUpdate(
            {
                status: String(doc.status),
                reviewReason: doc.reviewReason,
                reviewedAt: doc.reviewedAt
            },
            parsed.data
        )
        if (!patchPlan.ok) {
            return c.json({ error: patchPlan.error }, patchPlan.status)
        }
        await db.collection('submissions').updateOne({ slug }, { $set: patchPlan.update })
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

export default router
