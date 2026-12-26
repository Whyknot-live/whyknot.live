import type { Db, Filter } from 'mongodb'
import { getDb } from './mongo'

// Entitlements are the source of truth for paid tiers.
// Collections: entitlements, payment_orders, payment_events.

export type Tier = 'verified' | 'pro' | 'team'

export type EntitlementGrantInput = {
    email: string
    tier: Tier
    razorpayPaymentId?: string
    razorpayOrderId?: string
    razorpaySubscriptionId?: string
    /** The provider's charge time, used to reject a late event from an older subscription. */
    razorpayChargedAt?: Date
}

export type EntitlementTierState = {
    status?: string
    razorpayPaymentId?: string | null
    razorpayOrderId?: string | null
    razorpaySubscriptionId?: string | null
    razorpayRefundId?: string | null
    razorpayChargedAt?: Date
    updatedAt?: Date
}

export type EntitlementDoc = {
    email?: string
    /** The legacy flat tier. A newer document may also carry one state per `tiers.<tier>`. */
    tier?: Tier
    status?: string
    razorpayPaymentId?: string | null
    razorpayOrderId?: string | null
    razorpaySubscriptionId?: string | null
    updatedAt?: Date
    tiers?: Partial<Record<Tier, EntitlementTierState>>
}

export type EntitlementWrite = {
    filter: { email: string } & Record<string, unknown>
    update: {
        $set: Record<string, unknown>
        /** Empty for a revoke: it must never create a row. */
        $setOnInsert: { createdAt?: Date }
    }
    options: { upsert: boolean }
}

/** A refund or a cancelled subscription taking back the tier that payment bought. */
export type EntitlementRevokeInput = {
    email: string
    tier: Tier
    reason: 'refunded' | 'cancelled'
    razorpayPaymentId?: string
    razorpayOrderId?: string
    razorpayRefundId?: string
    razorpaySubscriptionId?: string
}

export interface EntitlementsCollection {
    findOne(filter: { email: string }): Promise<EntitlementDoc | null>
    updateOne(
        filter: EntitlementWrite['filter'],
        update: EntitlementWrite['update'],
        options: EntitlementWrite['options'],
    ): Promise<unknown>
}

const TIER_RANK: Record<Tier, number> = { verified: 1, pro: 2, team: 3 }

function isTier(value: unknown): value is Tier {
    return value === 'verified' || value === 'pro' || value === 'team'
}

/**
 * The highest active tier a document holds, wherever it keeps it.
 *
 * A legacy document stores its paid tier in the top-level `tier`; a newer one keeps one state per
 * `tiers.<tier>`. Both must take part in the comparison, or a legacy Team holder who later buys
 * Verified reads back as Verified and loses the higher tier.
 *
 * Where a document carries both homes for the same tier, the per-tier record is newer and wins
 * outright — including when it says refunded or cancelled. Otherwise a flat `status: 'active'` left
 * behind by the old writer would outrank a refund forever and the buyer would keep a paid tier.
 */
type TierStates = Partial<Record<Tier, EntitlementTierState>>

/** Roll an older flat schema forward for this tier; a later old-version write wins that tier. */
function effectiveStates(doc: EntitlementDoc): TierStates {
    const states: TierStates = { ...doc.tiers }
    if (isTier(doc.tier)) {
        const own = states[doc.tier]
        const flatIsNewer = Boolean(doc.updatedAt && (!own?.updatedAt || doc.updatedAt > own.updatedAt))
        if (!own || flatIsNewer) {
            states[doc.tier] = {
                status: doc.status,
                razorpayPaymentId: doc.razorpayPaymentId,
                razorpayOrderId: doc.razorpayOrderId,
                razorpaySubscriptionId: doc.razorpaySubscriptionId,
                updatedAt: doc.updatedAt,
            }
        }
    }
    return states
}

const flatIsNewer = (doc: EntitlementDoc, tier: Tier): boolean =>
    doc.tier === tier && Boolean(doc.updatedAt &&
        (!doc.tiers?.[tier]?.updatedAt || doc.updatedAt > doc.tiers[tier]!.updatedAt!))

function withState(doc: EntitlementDoc, tier: Tier, state: EntitlementTierState): EntitlementDoc {
    return {
        ...doc,
        tier,
        status: state.status,
        razorpayPaymentId: state.razorpayPaymentId ?? null,
        razorpayOrderId: state.razorpayOrderId ?? null,
        razorpaySubscriptionId: state.razorpaySubscriptionId ?? null,
        updatedAt: state.updatedAt ?? doc.updatedAt,
    }
}

export function selectEntitlement(doc: EntitlementDoc | null): EntitlementDoc | null {
    if (!doc) return null
    const states = effectiveStates(doc)
    let active: Tier | null = null
    for (const tier of ['verified', 'pro', 'team'] as const) {
        const state = states[tier]
        // A legacy row with no status was readable before; rolling it forward cannot remove access.
        if (state && (state.status === 'active' || state.status === undefined) && (!active || TIER_RANK[tier] > TIER_RANK[active])) active = tier
    }
    if (active) return withState(doc, active, states[active]!)

    // Keep an explicit ended pointer for both the new reader and the old flat-only reader. Merely
    // returning null here would let the old schema retain 'active' after a refund.
    const ended = (['verified', 'pro', 'team'] as const).filter((tier) => states[tier]?.status !== undefined)
    if (!ended.length) return null
    ended.sort((a, b) => {
        if (a === doc.tier) return -1
        if (b === doc.tier) return 1
        const time = (states[b]?.updatedAt?.getTime() ?? 0) - (states[a]?.updatedAt?.getTime() ?? 0)
        return time || TIER_RANK[b] - TIER_RANK[a]
    })
    return withState(doc, ended[0], states[ended[0]]!)
}

/**
 * The write for one grant. Each tier writes only its own dotted state, so two grants for one email
 * compose in Mongo instead of replacing one another: a pro subscriber who buys the verified badge
 * keeps `tiers.pro` active, and the reader chooses the highest active tier. Payment references are
 * only written when the caller supplies them, so a badge purchase cannot erase a subscription id.
 */
function stateSets(states: TierStates, target?: Tier): Record<string, unknown> {
    const set: Record<string, unknown> = {}
    for (const tier of ['verified', 'pro', 'team'] as const) {
        const state = states[tier]
        if (!state || (target && tier !== target && Object.keys(state).length === 0)) continue
        for (const field of ['status', 'razorpayPaymentId', 'razorpayOrderId', 'razorpaySubscriptionId',
            'razorpayRefundId', 'razorpayChargedAt', 'updatedAt'] as const) {
            if (state[field] !== undefined) set[`tiers.${tier}.${field}`] = state[field]
        }
    }
    return set
}

/** Write the exact active (or last ended) selection into every field the old version reads. */
function flatSets(doc: EntitlementDoc, now: Date): Record<string, unknown> {
    const selected = selectEntitlement(doc)
    return {
        email: doc.email,
        tier: selected?.tier ?? null,
        status: selected?.status ?? null,
        razorpayPaymentId: selected?.razorpayPaymentId ?? null,
        razorpayOrderId: selected?.razorpayOrderId ?? null,
        razorpaySubscriptionId: selected?.razorpaySubscriptionId ?? null,
        // The same time as the tier it copies, so only a later write by the old version looks newer.
        updatedAt: selected?.updatedAt ?? now,
    }
}

function lateOldCharge(doc: EntitlementDoc | null, input: EntitlementGrantInput): boolean {
    if (!doc || !input.razorpaySubscriptionId || !input.razorpayChargedAt) return false
    const selected = selectEntitlement(doc)
    if (selected?.status !== 'active' || !selected.tier ||
        selected.razorpaySubscriptionId === input.razorpaySubscriptionId) return false
    const current = effectiveStates(doc)[selected.tier]
    if (!current?.razorpaySubscriptionId) return false
    const currentAt = current.razorpayChargedAt ?? current.updatedAt
    return Boolean(currentAt && currentAt > input.razorpayChargedAt)
}

export function buildEntitlementGrant(input: EntitlementGrantInput, now = new Date(), doc: EntitlementDoc | null = null): EntitlementWrite {
    const email = input.email.toLowerCase()
    const tiers = doc ? effectiveStates(doc) : {}
    tiers[input.tier] = {
        ...tiers[input.tier],
        status: 'active',
        updatedAt: now,
        ...(input.razorpayPaymentId ? { razorpayPaymentId: input.razorpayPaymentId } : {}),
        ...(input.razorpayOrderId ? { razorpayOrderId: input.razorpayOrderId } : {}),
        ...(input.razorpaySubscriptionId ? { razorpaySubscriptionId: input.razorpaySubscriptionId } : {}),
        ...(input.razorpayChargedAt ? { razorpayChargedAt: input.razorpayChargedAt } : {}),
    }
    const next: EntitlementDoc = { ...doc, email, tiers }
    if (lateOldCharge(doc, input)) {
        // The newer active subscription stays as it is; the old charge only shows in payment_events.
        next.tiers = effectiveStates(doc!)
    }
    return {
        filter: { email },
        update: { $set: { ...stateSets(next.tiers ?? {}), ...flatSets(next, now) }, $setOnInsert: { createdAt: now } },
        // Only a first grant may create the row: a lost race must read again, never insert.
        options: { upsert: !doc },
    }
}

function isDuplicateKeyError(err: unknown): boolean {
    return Boolean(err && typeof err === 'object' && 'code' in err && err.code === 11000)
}

function snapshot(doc: EntitlementDoc | null): Record<string, unknown> {
    if (!doc) return { updatedAt: { $exists: false } }
    // Flat fields and the whole tier map are the inputs to the flat mirror. If either changes,
    // Mongo rejects this write and the next attempt recomputes from the newer document.
    return {
        updatedAt: doc.updatedAt ?? null,
        tier: doc.tier ?? null,
        status: doc.status ?? null,
        razorpayPaymentId: doc.razorpayPaymentId ?? null,
        razorpayOrderId: doc.razorpayOrderId ?? null,
        razorpaySubscriptionId: doc.razorpaySubscriptionId ?? null,
        tiers: doc.tiers ?? null,
    }
}

const changed = (result: unknown): boolean => {
    const counts = result as { matchedCount?: number; upsertedCount?: number } | undefined
    return counts?.matchedCount === 1 || counts?.upsertedCount === 1
}

/** Serialize the read/mirror/write cycle with a compare-and-set, never with a stale blind update. */
export async function applyEntitlementGrant(
    collection: EntitlementsCollection,
    input: EntitlementGrantInput,
    now = new Date(),
): Promise<EntitlementWrite> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const doc = await collection.findOne({ email: input.email.toLowerCase() })
        const write = buildEntitlementGrant(input, now, doc)
        try {
            const result = await collection.updateOne({ ...write.filter, ...snapshot(doc) }, write.update, write.options)
            if (changed(result)) return write
        } catch (err) {
            if (!isDuplicateKeyError(err)) throw err
        }
    }
    throw new Error('entitlement grant changed five times while it was being written')
}

export async function grantEntitlement(input: EntitlementGrantInput) {
    const db = getDb()
    await applyEntitlementGrant(db.collection('entitlements') as unknown as EntitlementsCollection, input)
}

/**
 * The write that takes one tier back. It touches only that tier's own dotted state, so a lower tier
 * the same buyer still holds survives, and it never upserts: a refund for an address we never
 * granted must not create a phantom row. `status` carries the reason, so the reader already treats
 * a refunded or cancelled tier as no longer paid (`selectEntitlement`), and a later successful
 * charge writes `active` again through the ordinary grant.
 */
function revokeScope(input: EntitlementRevokeInput, doc: EntitlementDoc | null): Record<string, unknown> {
    if (!doc) return { _id: { $exists: false } }
    const tierPath = `tiers.${input.tier}`
    const legacy = doc.tier === input.tier && (!doc.tiers?.[input.tier] || flatIsNewer(doc, input.tier))
    const prefix = legacy ? '' : `${tierPath}.`
    const base: Record<string, unknown> = legacy ? { tier: input.tier } : {}
    const state = effectiveStates(doc)[input.tier]
    if (input.reason === 'cancelled') {
        return input.razorpaySubscriptionId && state?.razorpaySubscriptionId === input.razorpaySubscriptionId
            ? { ...base, [`${prefix}razorpaySubscriptionId`]: input.razorpaySubscriptionId }
            : { _id: { $exists: false } }
    }
    if (input.razorpayPaymentId && state?.razorpayPaymentId === input.razorpayPaymentId) {
        return { ...base, [`${prefix}razorpayPaymentId`]: input.razorpayPaymentId }
    }
    if (input.razorpaySubscriptionId && state?.razorpaySubscriptionId === input.razorpaySubscriptionId) {
        return { ...base, [`${prefix}razorpaySubscriptionId`]: input.razorpaySubscriptionId }
    }
    const noIds = !state?.razorpayPaymentId && !state?.razorpaySubscriptionId && !state?.razorpayOrderId
    // The stored order lookup proves the buyer and product. The update itself also asserts that
    // this is legacy id-less data; cancellation never gets this fallback.
    if (input.razorpayOrderId && noIds) {
        return {
            ...base,
            [`${prefix}razorpayPaymentId`]: null,
            [`${prefix}razorpaySubscriptionId`]: null,
            [`${prefix}razorpayOrderId`]: null,
        }
    }
    return { _id: { $exists: false } }
}

export function buildEntitlementRevoke(input: EntitlementRevokeInput, now = new Date(), doc: EntitlementDoc | null = null): EntitlementWrite {
    const email = input.email.toLowerCase()
    const tiers = doc ? effectiveStates(doc) : {}
    tiers[input.tier] = {
        ...tiers[input.tier],
        status: input.reason,
        updatedAt: now,
        ...(input.razorpayPaymentId ? { razorpayPaymentId: input.razorpayPaymentId } : {}),
        ...(input.razorpayOrderId ? { razorpayOrderId: input.razorpayOrderId } : {}),
        ...(input.razorpayRefundId ? { razorpayRefundId: input.razorpayRefundId } : {}),
        ...(input.razorpaySubscriptionId ? { razorpaySubscriptionId: input.razorpaySubscriptionId } : {}),
    }
    const next: EntitlementDoc = { ...doc, email, tiers }
    return {
        // Ownership is a Mongo predicate, and snapshot(doc) below makes the read used to choose
        // this predicate part of the same compare-and-set rather than a racy pre-check.
        filter: { email, ...revokeScope(input, doc) },
        update: { $set: { ...stateSets(tiers), ...flatSets(next, now) }, $setOnInsert: {} },
        options: { upsert: false },
    }
}

/** Apply a revoke without ever creating a row; a stale subscription simply matches nothing. */
export async function applyEntitlementRevoke(
    collection: EntitlementsCollection,
    input: EntitlementRevokeInput,
    now = new Date(),
): Promise<EntitlementWrite> {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const doc = await collection.findOne({ email: input.email.toLowerCase() })
        const write = buildEntitlementRevoke(input, now, doc)
        // Nobody's record, or one that another payment pays for: nothing to take back.
        if (!doc || write.filter._id !== undefined) return write
        const result = await collection.updateOne({ ...write.filter, ...snapshot(doc) }, write.update, write.options)
        if (changed(result)) return write
    }
    throw new Error('entitlement revoke changed five times while it was being written')
}

export async function revokeEntitlement(input: EntitlementRevokeInput) {
    const db = getDb()
    await applyEntitlementRevoke(db.collection('entitlements') as unknown as EntitlementsCollection, input)
}

/**
 * Which address and tier a Razorpay payment bought. Razorpay's refund payloads carry the payment id
 * and none of our notes (`notes` live on the order, not the payment), so this per-tier field is the
 * one trustworthy join. Returns null for a payment that bought nothing.
 */
export async function findEntitlementByPaymentId(
    paymentId: string,
): Promise<{ email: string; tier: Tier } | null> {
    const db = getDb()
    const filter = {
        $or: [
            { 'tiers.verified.razorpayPaymentId': paymentId },
            { 'tiers.pro.razorpayPaymentId': paymentId },
            { 'tiers.team.razorpayPaymentId': paymentId },
            { razorpayPaymentId: paymentId },
        ],
    }
    const doc = await db
        .collection<EntitlementDoc>('entitlements')
        .findOne(filter as unknown as Filter<EntitlementDoc>)
    if (!doc || typeof doc.email !== 'string') return null
    for (const tier of ['verified', 'pro', 'team'] as const) {
        if (doc.tiers?.[tier]?.razorpayPaymentId === paymentId) return { email: doc.email, tier }
    }
    if (isTier(doc.tier) && doc.razorpayPaymentId === paymentId) return { email: doc.email, tier: doc.tier }
    return null
}

export async function getEntitlement(email: string) {
    const db = getDb()
    const doc = await db.collection<EntitlementDoc>('entitlements').findOne({ email: email.toLowerCase() })
    return selectEntitlement(doc)
}

export class PaymentEventBusyError extends Error {
    constructor() {
        super('this payment event is already being worked on')
        this.name = 'PaymentEventBusyError'
    }
}

/** How long one event may be worked on before another delivery may take it over. */
export const EVENT_STALE_MS = 2 * 60 * 1000

/**
 * True: this event is ours to do. False: it was done before. Throws PaymentEventBusyError while somebody
 * else is at it, so the payment company asks again: a process that died on the way must not count as done.
 */
export async function recordPaymentEvent(input: {
    eventId?: string
    paymentId?: string
    orderId?: string
    subscriptionId?: string
    type: string
    status?: string
    raw: unknown
}, db: Pick<Db, 'collection'> = getDb()): Promise<boolean> {
    const key = input.eventId ?? `${input.type}:${input.paymentId ?? input.orderId ?? input.subscriptionId ?? Date.now()}`
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const at = new Date()
        try {
            await db.collection('payment_events').insertOne({
                key,
                ...input,
                state: 'working',
                workingAt: at,
                createdAt: at,
            })
            return true
        } catch (err: unknown) {
            if (!(err && typeof err === 'object' && 'code' in err && err.code === 11000)) throw err
        }
        const held = await db.collection('payment_events').findOne({ key })
        // Rows written before state existed are completed events, never fresh work to repeat.
        if (!held || held.state !== 'working') return false
        const workingAt = held.workingAt instanceof Date ? held.workingAt : null
        if (workingAt && at.getTime() - workingAt.getTime() < EVENT_STALE_MS) throw new PaymentEventBusyError()
        const fence = workingAt ? { workingAt } : { workingAt: { $exists: false } }
        const took = await db.collection('payment_events').updateOne(
            { key, state: 'working', ...fence },
            { $set: { ...input, state: 'working', workingAt: at } },
        )
        if (took.modifiedCount === 1) return true
    }
    throw new PaymentEventBusyError()
}

/** Completion stays with the key: a process crash cannot turn a successful grant into a new one. */
export async function completePaymentEvent(key: string, db: Pick<Db, 'collection'> = getDb()): Promise<void> {
    await db.collection('payment_events').updateOne(
        { key, state: 'working' },
        { $set: { state: 'done', doneAt: new Date() }, $unset: { workingAt: '' } },
    )
}

// Removes a dedupe key so a webhook whose side effect failed can be
// redelivered and reprocessed (see processWebhook — the key is written before
// the effects, so a failure must unpublish it or Razorpay's retry would dedupe
// past the failure). Idempotent: deleting a missing key is a no-op.
export async function deletePaymentEvent(key: string): Promise<void> {
    const db = getDb()
    await db.collection('payment_events').deleteOne({ key })
}
