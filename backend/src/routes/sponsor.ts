import { randomUUID } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { getRazorpay, isPaymentsConfigured } from '../utils/razorpay'
import { connectRedis, rateLimitCheck } from '../utils/redis'
import { getClientAddress } from '../utils/request'
import { rateLimitMiddleware } from '../middleware/security'
import { verify } from 'hono/jwt'
import { getCookie } from 'hono/cookie'
import { apiLogger } from '../utils/logger'
import { verifyMakerSession } from '../utils/maker-session'
import { PUBLIC_SUBMISSION_STATUS } from '../utils/catalog'
import { normalizeUrl } from '../utils/submit'
import { extractBearerToken, makerSessionSecret } from './submit'

// Sponsored slots (P1): sell attention, never rank (C3). Razorpay-first, INR-only (C1).
// Inventory lives OUTSIDE the ranked grid — BoostSlot renders SponsoredTag and
// rank inputs have no sponsored field (see /legal/methodology#sponsored-metrics).
//
// Spot claims are auth-first (ruling #9, 12 Dec 2026): POST /sponsor/order
// requires a maker session (the comments/submit pattern) belonging to the
// launch being sponsored — resolved from the order URL (whyknot launch-URL
// slug form, else the submit store's urlNormalized key) and matched by the
// house owner rule (session slug + makerHandle exact, as in submit PATCH).
// Anonymous attribution never creates an order. After the owner match, the
// order handler enforces listed+screened eligibility (GOAL-06) before any
// slot read or order write; payments-unconfigured still answers first.

export const SPONSORED_SLOTS = ['launch-boost', 'newsletter'] as const
export type SponsoredSlot = (typeof SPONSORED_SLOTS)[number]

// TrustMRR-ladder INR shape, stored in paise for Razorpay.
export const SLOT_AMOUNTS_PAISE: Record<SponsoredSlot, number> = {
    'launch-boost': 250000,
    newsletter: 1500000
} as const

// Event kinds CTR is computed from (see /sponsor/metrics).
export const SLOT_EVENT_KINDS = ['impression', 'click'] as const
export type SlotEventKind = (typeof SLOT_EVENT_KINDS)[number]

export const SLOT_CURRENCY = 'INR'
export const SLOT_CAPACITY_PER_DAY = 1
export const SLOT_WINDOW_DAYS = 30

// A checkout in flight holds its date for this long. The order row is created
// before the sponsor pays, so without a hold two sponsors could start paying
// for the same date. The hold is short on purpose: an abandoned checkout must
// not block the date for long (the old unique index blocked it forever).
export const SLOT_PENDING_HOLD_MINUTES = 15
export const SLOT_PENDING_HOLD_MS = SLOT_PENDING_HOLD_MINUTES * 60 * 1000

// Strict per-route throttle and active-hold caps for unauthenticated order creation
// so a single IP or email cannot exhaust the 60-slot calendar.
export const SPONSOR_ORDER_RATE_LIMIT_MAX = 5
export const SPONSOR_ORDER_RATE_LIMIT_WINDOW_SECONDS = 15 * 60
export const SPONSOR_MAX_ACTIVE_HOLDS_PER_IP = 2
export const SPONSOR_MAX_ACTIVE_HOLDS_PER_EMAIL = 2

// True while an unfinished order still holds its date. A row without a usable
// createdAt is treated as expired: an unknown age must never block a date
// forever.
export function isPendingHoldActive(
    doc: { status?: string; createdAt?: Date | string | null },
    now: Date = new Date()
): boolean {
    if (doc.status !== 'created') return false
    if (!doc.createdAt) return false
    const created = doc.createdAt instanceof Date ? doc.createdAt : new Date(doc.createdAt)
    const createdMs = created.getTime()
    if (Number.isNaN(createdMs)) return false
    return now.getTime() - createdMs < SLOT_PENDING_HOLD_MS
}

export const ELIGIBILITY_NOTE =
    'Sponsored slots are for listed + screened launches only (Product Hunt rule: never brand-new or unscreened). ' +
    'Sponsorship buys a labeled placement; it cannot change a score, a rank, or a badge.'

export function formatSlotDate(d: Date): string {
    return d.toISOString().slice(0, 10)
}

export function getSlotDateRange(now: Date = new Date()): string[] {
    const startStr = now.toISOString().slice(0, 10)
    const start = new Date(`${startStr}T00:00:00.000Z`)
    const out: string[] = []
    for (let i = 0; i < SLOT_WINDOW_DAYS; i += 1) {
        out.push(new Date(start.getTime() + i * 86_400_000).toISOString().slice(0, 10))
    }
    return out
}

export function isValidSlotDate(dateStr: string, now: Date = new Date()): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false
    const parsed = new Date(`${dateStr}T00:00:00.000Z`)
    if (Number.isNaN(parsed.valueOf())) return false
    // Reject calendar overflow (e.g. 2026-02-30 normalizes to March).
    if (parsed.toISOString().slice(0, 10) !== dateStr) return false
    const todayStr = now.toISOString().slice(0, 10)
    const today = new Date(`${todayStr}T00:00:00.000Z`)
    const max = new Date(today.getTime() + SLOT_WINDOW_DAYS * 86_400_000)
    return parsed >= today && parsed <= max
}

export function isEligibleForSponsorship(input: { listed: boolean; screened: boolean }): boolean {
    return input.listed === true && input.screened === true
}

const emailSchema = z.string().email().max(254)

const boostQuerySchema = z.object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
})

const orderSchema = z.object({
    email: emailSchema,
    slot: z.enum(SPONSORED_SLOTS),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    url: z.string().url().max(2048)
})

/** The slice of the driver the sponsor routes need, so a test can pass a fake. */
export interface SponsorCollection {
    findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
    insertOne(doc: Record<string, unknown>): Promise<{ insertedId?: unknown }>
    find?(filter: Record<string, unknown>): {
        project(projection: Record<string, unknown>): {
            toArray(): Promise<Array<Record<string, unknown>>>
        }
    }
    countDocuments?(filter: Record<string, unknown>): Promise<number>
    findOneAndUpdate?(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
        options?: Record<string, unknown>
    ): Promise<Record<string, unknown> | null>
    updateOne?(
        filter: Record<string, unknown>,
        update: Record<string, unknown>
    ): Promise<{ matchedCount?: number }>
    deleteOne?(filter: Record<string, unknown>): Promise<{ deletedCount?: number }>
}

export interface SponsorDb {
    collection(name: string): SponsorCollection
}

export type RazorpayOrderInput = {
    amount: number
    currency: string
    receipt: string
    notes: Record<string, string>
}

export interface SponsorDeps {
    /** Resolve the database per request; production connects lazily, a test hands over a fake. */
    db?: () => Promise<SponsorDb>
    /** The maker-session key; a test signs its own tokens with a fixed secret. */
    secret?: () => string
    paymentsConfigured?: () => boolean
    createRazorpayOrder?: (input: RazorpayOrderInput) => Promise<{ id: string; amount: number; currency: string }>
    keyId?: () => string | undefined
    currency?: () => string
    now?: () => Date
    /** Rate-limit key prefix for POST /sponsor/order (defaults to 'sponsor-order'). */
    rateLimitKeyPrefix?: string
}

async function defaultDb(): Promise<SponsorDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as SponsorDb
}

function defaultSecret(): string {
    return makerSessionSecret(validateEnv())
}

async function defaultCreateRazorpayOrder(input: RazorpayOrderInput): Promise<{ id: string; amount: number; currency: string }> {
    const rzp = getRazorpay()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return (rzp.orders as any).create(input)
}

/**
 * The launch slug a whyknot.live `/launches/<slug>` URL names, or null for any
 * other URL (the destination-URL form the order route resolves by
 * urlNormalized instead). The sponsor form's own placeholder teaches the
 * whyknot form, so both spellings must find the same submission.
 */
function launchSlugFromUrl(raw: string): string | null {
    try {
        const parsed = new URL(raw)
        if (!/(^|\.)whyknot\.live$/i.test(parsed.hostname)) return null
        const match = /^\/launches\/([^/]+)\/?$/.exec(parsed.pathname)
        return match ? decodeURIComponent(match[1]) : null
    } catch {
        return null
    }
}

export type SlotOrderDoc = {
    orderId: string
    email: string
    slot: SponsoredSlot
    date: string
    url: string
    amount: number
    currency: string
    // 'created' = checkout started, 'paid' = the slot is sold, 'conflict' =
    // the sponsor paid but the date was taken first (needs a human decision).
    status: 'created' | 'paid' | 'conflict'
    createdAt: Date
    paidAt?: Date
    conflictAt?: Date
    // The verified maker session that claimed the spot (ruling #9). Absent on
    // rows written before auth-first; always the SESSION identity, never payload.
    makerHandle?: string
    slug?: string
}

export type SlotHoldDoc = {
    slot: SponsoredSlot
    date: string
    email: string
    clientIp: string
    holdToken: string
    orderId?: string
    createdAt: Date
    expiresAt: Date
}

export type SlotEventDoc = {
    slot: SponsoredSlot
    kind: SlotEventKind
    date?: string
    createdAt: Date
}

// Minimal structural handle for slot_orders (lets the webhook flip paid in
// payments.ts and lets tests inject a fake store without a Mongo connection).
export interface SlotOrderStore {
    findOne(filter: Record<string, unknown>): Promise<SlotOrderDoc | null>
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>
    ): Promise<{ matchedCount: number }>
}

// A captured Razorpay payment for a sponsor order flips its slot_order
// created -> paid (wired from the payments webhook). Idempotent: the update
// only matches status 'created', so redeliveries and concurrent deliveries
// flip exactly once — fill and revenue can never double-count.
// Amount/currency come from the signature-verified webhook payload; a
// mismatch fails closed (log, no flip), mirroring the /payments/verify
// amount_mismatch behaviour.
export async function markSponsorOrderPaid(
    store: SlotOrderStore,
    input: { orderId: string; amount?: number; currency?: string }
): Promise<boolean> {
    const doc = await store.findOne({ orderId: input.orderId })
    // Not a sponsor order (entitlement orders live in payment_orders) — nothing to flip.
    if (!doc) return false
    if (doc.status !== 'created') return false
    if (typeof input.amount === 'number' && input.amount !== doc.amount) {
        apiLogger.warn('sponsor slot payment amount mismatch', { orderId: input.orderId })
        return false
    }
    if (typeof input.currency === 'string' && input.currency !== doc.currency) {
        apiLogger.warn('sponsor slot payment currency mismatch', { orderId: input.orderId })
        return false
    }
    // One paid order per slot+date, enforced by a partial unique index. If
    // another order already owns that date the update is rejected by the
    // database: this sponsor has paid, but the date is gone. Do not grant the
    // slot and do not hide it either — mark the order as a conflict so it is
    // counted in the admin metrics and a human can decide on a refund.
    try {
        const res = await store.updateOne(
            { orderId: input.orderId, status: 'created' },
            { $set: { status: 'paid', paidAt: new Date() } }
        )
        return res.matchedCount === 1
    } catch (err) {
        const code = err && typeof err === 'object' && 'code' in err ? err.code : undefined
        if (code !== 11000) throw err
        apiLogger.error('sponsor slot conflict: the date was already paid for', {
            orderId: input.orderId,
            slot: doc.slot,
            date: doc.date
        })
        await store.updateOne(
            { orderId: input.orderId },
            { $set: { status: 'conflict', conflictAt: new Date() } }
        )
        return false
    }
}

export function campaignTitleFromUrl(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, '')
    } catch {
        return url
    }
}

// Pure read shared with tests (store injection, same pattern as
// markSponsorOrderPaid): a paid boost order on `date` -> the campaign, else null.
export async function getActiveBoostCampaign(
    store: Pick<SlotOrderStore, 'findOne'>,
    date: string
): Promise<BoostCampaignRead> {
    const doc = await store.findOne({ slot: 'launch-boost', date, status: 'paid' })
    if (!doc || typeof doc.url !== 'string' || !doc.url) {
        return { slot: 'launch-boost', campaign: null }
    }
    return { slot: 'launch-boost', campaign: { title: campaignTitleFromUrl(doc.url), url: doc.url } }
}


export function parseSlotEvent(body: unknown): SlotEventInput | null {
    const parsed = eventSchema.safeParse(body)
    return parsed.success ? parsed.data : null
}

export function buildSlotEvent(input: SlotEventInput, now: Date = new Date()): SlotEventDoc {
    return { slot: input.slot, kind: input.kind, createdAt: now }
}


export const RANK_INPUT_FIELDS = ['rank', 'publishedAt', 'votes', 'comments'] as const

export function countSponsoredRankInputs(rankInputs: readonly string[]): number {
    return rankInputs.filter((field) => /sponsor/i.test(field)).length
}

export type SponsorEventCountRow = {
    slot?: unknown
    kind?: unknown
    count?: number
}

export type SponsorMetricsResult = {
    labelCoverage: number
    rankInputFieldsContainingSponsored: number
    occupancy: number
    revenuePaise: number
    currency: string
    ctrPerSlot: Record<SponsoredSlot, { impressions: number; clicks: number; ctr: number }>
    windowDays: number
    capacityPerDay: number
    conflicts: number
}

type SlotOrdersFacetResult = {
    paid: Array<{ revenuePaise?: number; paidInWindow?: number }>
    conflicts: Array<{ count?: number }>
}

export function assembleSponsorMetrics(input: {
    revenuePaise: number
    paidInWindow: number
    conflicts: number
    eventCounts: SponsorEventCountRow[]
    /** Defaults to RANK_INPUT_FIELDS; tests pass realistic/leaked lists. */
    rankInputs?: readonly string[]
}): SponsorMetricsResult {
    const totalCapacity = SLOT_WINDOW_DAYS * SPONSORED_SLOTS.length
    const occupancy = totalCapacity === 0 ? 0 : input.paidInWindow / totalCapacity
    const ctrPerSlot: Record<SponsoredSlot, { impressions: number; clicks: number; ctr: number }> = {
        'launch-boost': { impressions: 0, clicks: 0, ctr: 0 },
        newsletter: { impressions: 0, clicks: 0, ctr: 0 }
    }
    for (const row of input.eventCounts) {
        if (row.slot !== 'launch-boost' && row.slot !== 'newsletter') continue
        const count = typeof row.count === 'number' && Number.isFinite(row.count) ? row.count : 0
        if (row.kind === 'impression') ctrPerSlot[row.slot].impressions += count
        if (row.kind === 'click') ctrPerSlot[row.slot].clicks += count
    }
    for (const slot of SPONSORED_SLOTS) {
        const { impressions, clicks } = ctrPerSlot[slot]
        ctrPerSlot[slot].ctr = impressions === 0 ? 0 : clicks / impressions
    }
    return {
        // Label coverage is 1 by construction: BoostSlot always renders
        // SponsoredTag. sponsor.test.ts guards the component sources themselves
        // (there is no frontend test runner), so this constant is never
        // self-asserted in tests.
        labelCoverage: 1,
        rankInputFieldsContainingSponsored: countSponsoredRankInputs(input.rankInputs ?? RANK_INPUT_FIELDS),
        occupancy,
        revenuePaise: input.revenuePaise,
        currency: SLOT_CURRENCY,
        ctrPerSlot,
        windowDays: SLOT_WINDOW_DAYS,
        capacityPerDay: SLOT_CAPACITY_PER_DAY,
        // Sponsors are shown these numbers (C3): a paid order that lost its
        // date must be visible, never quietly dropped.
        conflicts: input.conflicts
    }
}

export function buildSlotOrdersMetricsPipeline(dates: string[]): Record<string, unknown>[] {
    return [
        { $match: { status: { $in: ['paid', 'conflict'] } } },
        // Project only indexed fields so MongoDB can satisfy this via a covered
        // index scan on { status: 1, date: 1, amount: 1 }.
        { $project: { _id: 0, status: 1, date: 1, amount: 1 } },
        {
            $facet: {
                paid: [
                    { $match: { status: 'paid' } },
                    {
                        $group: {
                            _id: null,
                            revenuePaise: {
                                $sum: {
                                    $cond: [{ $isNumber: '$amount' }, '$amount', 0]
                                }
                            },
                            paidInWindow: {
                                $sum: {
                                    $cond: [{ $in: ['$date', dates] }, 1, 0]
                                }
                            }
                        }
                    }
                ],
                conflicts: [
                    { $match: { status: 'conflict' } },
                    { $count: 'count' }
                ]
            }
        }
    ]
}

export function buildSlotEventsMetricsPipeline(): Record<string, unknown>[] {
    return [
        {
            $match: {
                slot: { $in: [...SPONSORED_SLOTS] },
                kind: { $in: [...SLOT_EVENT_KINDS] }
            }
        },
        {
            $group: {
                _id: { slot: '$slot', kind: '$kind' },
                count: { $sum: 1 }
            }
        },
        {
            $project: {
                _id: 0,
                slot: '$_id.slot',
                kind: '$_id.kind',
                count: 1
            }
        }
    ]
}

export function computeSponsorMetrics(input: {
    paidOrders: Array<{ date?: string; amount?: number }>
    events: Array<{ slot?: unknown; kind?: unknown }>
    dates: string[]
    /** Orders that were paid but lost their date to another order. */
    conflictOrders?: Array<{ date?: string }>
    /** Defaults to RANK_INPUT_FIELDS; tests pass realistic/leaked lists. */
    rankInputs?: readonly string[]
}): SponsorMetricsResult {
    const { paidOrders, events, dates, conflictOrders, rankInputs } = input
    const paidInWindow = paidOrders.filter((o) => o.date !== undefined && dates.includes(o.date)).length
    const revenuePaise = paidOrders.reduce((sum, o) => sum + (typeof o.amount === 'number' ? o.amount : 0), 0)
    const eventCounts: SponsorEventCountRow[] = events.map((evt) => ({
        slot: evt.slot,
        kind: evt.kind,
        count: 1
    }))
    return assembleSponsorMetrics({
        revenuePaise,
        paidInWindow,
        conflicts: (conflictOrders ?? []).length,
        eventCounts,
        rankInputs
    })
}


export type BoostCampaignRead = {
    slot: 'launch-boost'
    campaign: { title: string; url: string } | null
}


const eventSchema = z.object({
    slot: z.enum(SPONSORED_SLOTS),
    kind: z.enum(SLOT_EVENT_KINDS)
})
export type SlotEventInput = z.infer<typeof eventSchema>


// Availability — next 30d, capacity 1/day per slot.
// Taken = a paid order, or an unfinished checkout still inside its hold
// window. Both are excluded here so this endpoint and the order insert agree
// on what a sponsor can buy (the two used to disagree: availability counted
// paid orders only while the database blocked on every status).
export function createSponsorRouter(deps: SponsorDeps = {}): Hono {
    const resolveDb = deps.db ?? defaultDb
    const resolveSecret = deps.secret ?? defaultSecret
    const resolvePaymentsConfigured = deps.paymentsConfigured ?? isPaymentsConfigured
    const resolveCreateOrder = deps.createRazorpayOrder ?? defaultCreateRazorpayOrder
    const resolveKeyId = deps.keyId ?? (() => validateEnv().RAZORPAY_KEY_ID)
    const resolveCurrency = deps.currency ?? (() => validateEnv().RAZORPAY_CURRENCY ?? SLOT_CURRENCY)
    const getNow = deps.now ?? (() => new Date())

    const router = new Hono()

    router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

    router.get('/sponsor/availability', async (c) => {
        try {
            const db = await resolveDb()
            const now = getNow()
            const dates = getSlotDateRange(now)
            const holdCutoff = new Date(now.getTime() - SLOT_PENDING_HOLD_MS)
            const ordersCollection = db.collection('slot_orders')
            const holdsCollection = db.collection('slot_holds')
            const [orders, holds] = await Promise.all([
                ordersCollection
                    .find!({
                        date: { $in: dates },
                        $or: [
                            { status: 'paid' },
                            { status: 'created', createdAt: { $gte: holdCutoff } }
                        ]
                    })
                    .project({ slot: 1, date: 1 })
                    .toArray(),
                holdsCollection
                    .find!({
                        date: { $in: dates },
                        expiresAt: { $gt: now }
                    })
                    .project({ slot: 1, date: 1 })
                    .toArray()
            ])
            const takenSet = new Set([
                ...orders.map((t) => `${String(t.slot)}|${String(t.date)}`),
                ...holds.map((h) => `${String(h.slot)}|${String(h.date)}`)
            ])
            return c.json({
                currency: SLOT_CURRENCY,
                capacityPerDay: SLOT_CAPACITY_PER_DAY,
                windowDays: SLOT_WINDOW_DAYS,
                amountsPaise: { ...SLOT_AMOUNTS_PAISE },
                days: dates.map((date) => ({
                    date,
                    slots: {
                        'launch-boost': { available: !takenSet.has(`launch-boost|${date}`), capacity: SLOT_CAPACITY_PER_DAY },
                        newsletter: { available: !takenSet.has(`newsletter|${date}`), capacity: SLOT_CAPACITY_PER_DAY }
                    }
                }))
            })
        } catch (err) {
            apiLogger.error('sponsor availability failed', { error: err instanceof Error ? err.message : 'Unknown' })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    router.get('/sponsor/boost', async (c) => {
        const parsed = boostQuerySchema.safeParse(c.req.query())
        if (!parsed.success) {
            return c.json({ error: 'invalid_request' }, 400)
        }
        const now = getNow()
        const date = parsed.data.date ?? formatSlotDate(now)
        if (!isValidSlotDate(date, now)) {
            return c.json({ error: 'invalid_date' }, 400)
        }
        const env = validateEnv()
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
        try {
            const db = getDb()
            return c.json(await getActiveBoostCampaign(db.collection<SlotOrderDoc>('slot_orders'), date))
        } catch (err) {
            apiLogger.error('sponsor boost read failed', { error: err instanceof Error ? err.message : 'Unknown' })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    const orderRateLimit = rateLimitMiddleware({
        maxRequests: SPONSOR_ORDER_RATE_LIMIT_MAX,
        windowSeconds: SPONSOR_ORDER_RATE_LIMIT_WINDOW_SECONDS,
        keyPrefix: deps.rateLimitKeyPrefix ?? 'sponsor-order'
    })

    router.post('/sponsor/order', orderRateLimit, async (c) => {
        // Auth-first (ruling #9): a maker session, checked before any database
        // work — the same gate as comments/submit. Anonymous attribution never
        // creates an order; the owner match below binds the claim to this session.
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerSession(token, resolveSecret()) : null
        if (!token || !session) {
            apiLogger.warn('Sponsor order without a valid maker session')
            return c.json({ error: 'unauthorized' }, 401)
        }
        if (!resolvePaymentsConfigured()) {
            return c.json({ error: 'payments_not_configured' }, 503)
        }
        const body = await c.req.json().catch(() => null)
        const parsed = orderSchema.safeParse(body)
        if (!parsed.success) {
            return c.json({ error: 'invalid_request' }, 400)
        }
        const now = getNow()
        if (!isValidSlotDate(parsed.data.date, now)) {
            return c.json({ error: 'invalid_date' }, 400)
        }
        try {
            const db = await resolveDb()
            // Resolve the sponsored launch and require THIS session to own it, by
            // the house owner rule (submit PATCH): session slug and handle must
            // match the submission exactly. The launch is found by the whyknot
            // slug form when the URL has one, else by the submit store's
            // urlNormalized key (same normalization submit writes, lowercased).
            // No submission, wrong slug, or wrong handle all refuse as 403 —
            // submission existence is not leaked to a non-owner.
            const slugFromUrl = launchSlugFromUrl(parsed.data.url)
            let submission: Record<string, unknown> | null = null
            if (slugFromUrl) {
                submission = await db.collection('submissions').findOne({ slug: slugFromUrl })
            } else {
                let urlNormalized = ''
                try {
                    urlNormalized = normalizeUrl(parsed.data.url).toLowerCase()
                } catch {
                    urlNormalized = ''
                }
                if (urlNormalized) {
                    submission = await db.collection('submissions').findOne({ urlNormalized })
                }
            }
            if (
                !submission ||
                session.slug !== String(submission.slug ?? '') ||
                session.makerHandle !== String(submission.makerHandle ?? '')
            ) {
                apiLogger.warn('Sponsor order by a non-owner maker session', { slug: session.slug })
                return c.json({ error: 'forbidden' }, 403)
            }
            // Eligibility (GOAL-06): listed + screened, enforced here — after owner
            // match, before any slot read or order write. Listed means the catalog
            // publishes it (status approved, PUBLIC_SUBMISSION_STATUS); screened is
            // that same approval act — the store records no second screening field,
            // and admin approval is the only screening a submission ever gets.
            const listed = submission.status === PUBLIC_SUBMISSION_STATUS
            if (!isEligibleForSponsorship({ listed, screened: listed })) {
                apiLogger.warn('Sponsor order for an unlisted/unscreened launch', { slug: session.slug })
                return c.json({ error: 'not_eligible' }, 403)
            }

            const ordersCollection = db.collection('slot_orders')
            const holdsCollection = db.collection('slot_holds')
            const normalizedEmail = parsed.data.email.toLowerCase()
            const clientIp = getClientAddress(c)

            const existing = await ordersCollection.findOne({
                slot: parsed.data.slot,
                date: parsed.data.date,
                status: 'paid'
            })
            if (existing) {
                return c.json({ error: 'slot_taken' }, 409)
            }

            // Cap active unexpired holds per IP and per email before claiming a slot
            // or touching Razorpay so one caller cannot exhaust the 60-slot calendar.
            const [ipActiveHolds, emailActiveHolds] = await Promise.all([
                holdsCollection.countDocuments!({ clientIp, expiresAt: { $gt: now } }),
                holdsCollection.countDocuments!({ email: normalizedEmail, expiresAt: { $gt: now } })
            ])
            if (
                ipActiveHolds >= SPONSOR_MAX_ACTIVE_HOLDS_PER_IP ||
                emailActiveHolds >= SPONSOR_MAX_ACTIVE_HOLDS_PER_EMAIL
            ) {
                apiLogger.warn('sponsor active hold cap exceeded', {
                    ip: clientIp,
                    slot: parsed.data.slot,
                    date: parsed.data.date
                })
                return c.json({ error: 'too_many_pending_holds' }, 429)
            }

            // A checkout that is still in flight holds its date (covers any legacy
            // created order written before slot_holds existed).
            const holdCutoff = new Date(now.getTime() - SLOT_PENDING_HOLD_MS)
            const pending = await ordersCollection.findOne({
                slot: parsed.data.slot,
                date: parsed.data.date,
                status: 'created',
                createdAt: { $gte: holdCutoff }
            })
            if (pending) {
                return c.json({ error: 'slot_pending' }, 409)
            }

            // Atomically reserve the hold in slot_holds (unique index on { slot, date })
            // BEFORE calling Razorpay. Parallel callers race here; the loser gets E11000
            // and returns 409 slot_pending without creating an upstream order.
            const holdToken = randomUUID()
            const expiresAt = new Date(now.getTime() + SLOT_PENDING_HOLD_MS)
            let claimedHold: Record<string, unknown> | null = null
            try {
                claimedHold = await holdsCollection.findOneAndUpdate!(
                    {
                        slot: parsed.data.slot,
                        date: parsed.data.date,
                        expiresAt: { $lte: now }
                    },
                    {
                        $set: {
                            slot: parsed.data.slot,
                            date: parsed.data.date,
                            email: normalizedEmail,
                            clientIp,
                            holdToken,
                            createdAt: now,
                            expiresAt
                        },
                        $unset: { orderId: '' }
                    },
                    {
                        upsert: true,
                        returnDocument: 'after'
                    }
                )
            } catch (err) {
                if (err && typeof err === 'object' && 'code' in err && err.code === 11000) {
                    return c.json({ error: 'slot_pending' }, 409)
                }
                throw err
            }
            if (!claimedHold || claimedHold.holdToken !== holdToken) {
                return c.json({ error: 'slot_pending' }, 409)
            }

            const releaseHold = async () => {
                try {
                    await holdsCollection.deleteOne!({
                        slot: parsed.data.slot,
                        date: parsed.data.date,
                        holdToken
                    })
                } catch (releaseErr) {
                    apiLogger.warn('sponsor slot hold release failed', {
                        slot: parsed.data.slot,
                        date: parsed.data.date,
                        error: releaseErr instanceof Error ? releaseErr.message : 'Unknown'
                    })
                }
            }

            // Re-verify per-IP and per-email caps after claiming so concurrent
            // requests across different dates cannot bypass the cap.
            const [postIpHolds, postEmailHolds] = await Promise.all([
                holdsCollection.countDocuments!({ clientIp, expiresAt: { $gt: now } }),
                holdsCollection.countDocuments!({ email: normalizedEmail, expiresAt: { $gt: now } })
            ])
            if (
                postIpHolds > SPONSOR_MAX_ACTIVE_HOLDS_PER_IP ||
                postEmailHolds > SPONSOR_MAX_ACTIVE_HOLDS_PER_EMAIL
            ) {
                await releaseHold()
                apiLogger.warn('sponsor active hold cap exceeded (concurrent)', {
                    ip: clientIp,
                    slot: parsed.data.slot,
                    date: parsed.data.date
                })
                return c.json({ error: 'too_many_pending_holds' }, 429)
            }

            const amount = SLOT_AMOUNTS_PAISE[parsed.data.slot]
            const currency = resolveCurrency()
            const receipt = `spon_${now.getTime().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
            let order: { id: string; amount: number; currency: string }
            try {
                order = await resolveCreateOrder({
                    amount,
                    currency,
                    receipt,
                    notes: {
                        email: normalizedEmail,
                        slot: parsed.data.slot,
                        date: parsed.data.date,
                        url: parsed.data.url
                    }
                })
            } catch (err) {
                await releaseHold()
                throw err
            }

            const doc: SlotOrderDoc = {
                orderId: order.id,
                email: normalizedEmail,
                slot: parsed.data.slot,
                date: parsed.data.date,
                url: parsed.data.url,
                amount: order.amount,
                currency: order.currency,
                status: 'created',
                createdAt: now,
                // Stamped from the verified session (ruling #9) — never from payload fields.
                makerHandle: session.makerHandle,
                slug: session.slug
            }
            try {
                await ordersCollection.insertOne(doc as unknown as Record<string, unknown>)
            } catch (err) {
                await releaseHold()
                if (err && typeof err === 'object' && 'code' in err && err.code === 11000) {
                    apiLogger.warn('sponsor slot race (duplicate key)', { slot: parsed.data.slot, date: parsed.data.date })
                    return c.json({ error: 'slot_taken' }, 409)
                }
                throw err
            }

            await holdsCollection.updateOne!(
                { slot: parsed.data.slot, date: parsed.data.date, holdToken },
                { $set: { orderId: order.id } }
            )

            return c.json({
                orderId: order.id,
                amount: order.amount,
                currency: order.currency,
                keyId: resolveKeyId(),
                eligibility: {
                    listedAndScreenedRequired: true,
                    eligiblePredicate: 'listed && screened',
                    note: ELIGIBILITY_NOTE,
                    methodology: '/legal/methodology#sponsored-metrics'
                }
            })
        } catch (err) {
            apiLogger.error('sponsor order failed', { error: err instanceof Error ? err.message : 'Unknown' })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    // POST /sponsor/event — public beacon: records a slot impression or click.
    // No PII: slot id + event type only. The timestamp is server time; no client
    // input beyond the two enum fields (Zod-validated). Errors stay generic.
    router.post('/sponsor/event', async (c) => {
        const body = await c.req.json().catch(() => null)
        const parsed = parseSlotEvent(body)
        if (!parsed) {
            return c.json({ error: 'invalid_request' }, 400)
        }
        const limited = await enforceEventRateLimit(c)
        if (limited) return limited
        const env = validateEnv()
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
        try {
            const db = getDb()
            await db.collection<SlotEventDoc>('slot_events').insertOne(buildSlotEvent(parsed, getNow()))
            return c.json({ ok: true })
        } catch (err) {
            apiLogger.error('sponsor event ingest failed', { error: err instanceof Error ? err.message : 'Unknown' })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    router.get('/sponsor/metrics', async (c) => {
        // Admin-only: this returns lifetime revenue and CTR, not a public methodology
        // page (see /legal/methodology#sponsored-metrics for the public explanation).
        const token = getCookie(c, 'adminToken')
        if (!token) {
            return c.json({ error: 'unauthorized' }, 401)
        }
        const env = validateEnv()
        try {
            const payload = await verify(token, env.ADMIN_JWT_SECRET, 'HS256')
            if (payload.sub !== 'admin') {
                return c.json({ error: 'unauthorized' }, 401)
            }
        } catch {
            return c.json({ error: 'unauthorized' }, 401)
        }

        await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
        try {
            const db = getDb()
            const dates = getSlotDateRange(getNow())
            const [orderFacets, eventCounts] = await Promise.all([
                db.collection<SlotOrderDoc>('slot_orders')
                    .aggregate<SlotOrdersFacetResult>(buildSlotOrdersMetricsPipeline(dates))
                    .toArray(),
                db.collection<SlotEventDoc>('slot_events')
                    .aggregate<SponsorEventCountRow>(buildSlotEventsMetricsPipeline())
                    .toArray()
            ])
            const orderFacet = orderFacets[0]
            const paidSummary = orderFacet?.paid[0]
            const revenuePaise = typeof paidSummary?.revenuePaise === 'number' ? paidSummary.revenuePaise : 0
            const paidInWindow = typeof paidSummary?.paidInWindow === 'number' ? paidSummary.paidInWindow : 0
            const conflicts = typeof orderFacet?.conflicts[0]?.count === 'number' ? orderFacet.conflicts[0].count : 0
            return c.json(assembleSponsorMetrics({ revenuePaise, paidInWindow, conflicts, eventCounts }))
        } catch (err) {
            apiLogger.error('sponsor metrics failed', { error: err instanceof Error ? err.message : 'Unknown' })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    return router
}

// ---------- Slot event ingest (CTR input; fields exactly what metrics reads) ----------

// Pure parse shared with tests. Zod strips unknown keys, so a client-supplied
// timestamp (or anything else) can never reach slot_events — server time only.
// Per-IP budget for the beacon (mirrors claim.ts/waitlist.ts: Redis when
// configured, in-memory otherwise). Separate from the shared /api limiter so
// impressions cannot starve other API calls from the same visitor.
type LocalRateEntry = { count: number; expiresAt: number }
const recentEvents = new Map<string, LocalRateEntry>()
const EVENT_WINDOW = 60 * 1000 // 1 minute
const EVENT_MAX_PER_WINDOW = 30
const EVENT_MAX_TRACKED_IPS = 1000

function pruneEventRecent(now: number) {
    for (const [key, entry] of recentEvents) {
        if (entry.expiresAt <= now) {
            recentEvents.delete(key)
        }
    }
    if (recentEvents.size <= EVENT_MAX_TRACKED_IPS) {
        return
    }
    const entries = Array.from(recentEvents.entries())
    entries.sort((a, b) => a[1].expiresAt - b[1].expiresAt)
    for (const [key] of entries) {
        recentEvents.delete(key)
        if (recentEvents.size <= EVENT_MAX_TRACKED_IPS) {
            break
        }
    }
}

async function enforceEventRateLimit(c: Context): Promise<Response | null> {
    const env = validateEnv()
    const ip = getClientAddress(c)
    const key = `sponsor-event:${ip}`
    const useRedis = env.USE_REDIS_RATE_LIMIT === '1' && env.REDIS_URL

    if (useRedis && env.REDIS_URL) {
        try {
            await connectRedis(env.REDIS_URL)
            const rateLimit = await rateLimitCheck(key, EVENT_MAX_PER_WINDOW, 60)
            c.header('X-RateLimit-Limit', String(EVENT_MAX_PER_WINDOW))
            c.header('X-RateLimit-Remaining', String(rateLimit.remaining))
            c.header('X-RateLimit-Reset', String(rateLimit.resetAt))
            if (!rateLimit.allowed) {
                apiLogger.warn('Rate limit exceeded', { ip, endpoint: 'sponsor-event' })
                return c.json({ error: 'rate_limited' }, 429)
            }
            return null
        } catch (redisError) {
            apiLogger.error('Redis rate limit error, falling back to in-memory', {
                error: redisError instanceof Error ? redisError.message : 'Unknown error'
            })
        }
    }

    const now = Date.now()
    pruneEventRecent(now)
    const entry = recentEvents.get(key)
    if (!entry || entry.expiresAt <= now) {
        const resetAt = now + EVENT_WINDOW
        recentEvents.set(key, { count: 1, expiresAt: resetAt })
        c.header('X-RateLimit-Limit', String(EVENT_MAX_PER_WINDOW))
        c.header('X-RateLimit-Remaining', String(EVENT_MAX_PER_WINDOW - 1))
        c.header('X-RateLimit-Reset', String(resetAt))
        return null
    }
    entry.count += 1
    c.header('X-RateLimit-Limit', String(EVENT_MAX_PER_WINDOW))
    c.header('X-RateLimit-Remaining', String(Math.max(0, EVENT_MAX_PER_WINDOW - entry.count)))
    c.header('X-RateLimit-Reset', String(entry.expiresAt))
    if (entry.count > EVENT_MAX_PER_WINDOW) {
        apiLogger.warn('Rate limit exceeded (in-memory)', { ip, endpoint: 'sponsor-event' })
        return c.json({ error: 'rate_limited' }, 429)
    }
    return null
}

export default createSponsorRouter()
