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
}

export type EntitlementTierState = {
    status?: string
    razorpayPaymentId?: string | null
    razorpayOrderId?: string | null
    razorpaySubscriptionId?: string | null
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
    filter: { email: string }
    update: {
        $set: Record<string, unknown>
        $setOnInsert: { createdAt: Date }
    }
    options: { upsert: true }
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
export function selectEntitlement(doc: EntitlementDoc | null): EntitlementDoc | null {
    if (!doc) return null
    let bestTier: Tier | null = null
    let bestState: EntitlementTierState | undefined
    const consider = (tier: unknown, state: EntitlementTierState | undefined) => {
        if (!isTier(tier) || state?.status !== 'active') return
        if (bestTier === null || TIER_RANK[tier] > TIER_RANK[bestTier]) {
            bestTier = tier
            bestState = state
        }
    }
    for (const tier of ['verified', 'pro', 'team'] as const) consider(tier, doc.tiers?.[tier])
    const legacyOwnState = isTier(doc.tier) ? doc.tiers?.[doc.tier] : undefined
    consider(doc.tier, legacyOwnState ?? { status: doc.status, updatedAt: doc.updatedAt })
    if (bestTier !== null) {
        return {
            ...doc,
            tier: bestTier,
            status: bestState?.status ?? doc.status,
            updatedAt: bestState?.updatedAt ?? doc.updatedAt,
        }
    }
    // No active state anywhere. A legacy row that never recorded a status is still readable, but a
    // row whose status says refunded or cancelled is not a paid tier and must not read as one — and
    // a per-tier record that already says so settles its own tier whatever the flat field claims.
    if (!isTier(doc.tier)) return null
    if (legacyOwnState?.status !== undefined) return null
    return doc.status === undefined || doc.status === 'active' ? doc : null
}

/**
 * The write for one grant. Each tier writes only its own dotted state, so two grants for one email
 * compose in Mongo instead of replacing one another: a pro subscriber who buys the verified badge
 * keeps `tiers.pro` active, and the reader chooses the highest active tier. Payment references are
 * only written when the caller supplies them, so a badge purchase cannot erase a subscription id.
 */
export function buildEntitlementGrant(input: EntitlementGrantInput, now = new Date()): EntitlementWrite {
    const email = input.email.toLowerCase()
    const tierPath = `tiers.${input.tier}`
    const set: Record<string, unknown> = {
        email,
        [`${tierPath}.status`]: 'active',
        [`${tierPath}.updatedAt`]: now,
        updatedAt: now,
    }
    if (input.razorpayPaymentId) set[`${tierPath}.razorpayPaymentId`] = input.razorpayPaymentId
    if (input.razorpayOrderId) set[`${tierPath}.razorpayOrderId`] = input.razorpayOrderId
    if (input.razorpaySubscriptionId) set[`${tierPath}.razorpaySubscriptionId`] = input.razorpaySubscriptionId
    return {
        filter: { email },
        update: {
            $set: set,
            $setOnInsert: { createdAt: now },
        },
        options: { upsert: true },
    }
}

function isDuplicateKeyError(err: unknown): boolean {
    return Boolean(err && typeof err === 'object' && 'code' in err && err.code === 11000)
}

/** Apply a grant to a collection. Split out so a test can drive it with an in-memory store. */
export async function applyEntitlementGrant(
    collection: EntitlementsCollection,
    input: EntitlementGrantInput,
    now = new Date(),
): Promise<EntitlementWrite> {
    const write = buildEntitlementGrant(input, now)
    try {
        await collection.updateOne(write.filter, write.update, write.options)
    } catch (err) {
        if (!isDuplicateKeyError(err)) throw err
        // Two first upserts can race the unique email insert. Once the other writer's row exists,
        // the same dotted update applies to that row instead of inserting a duplicate.
        await collection.updateOne(write.filter, write.update, write.options)
    }
    return write
}

export async function grantEntitlement(input: EntitlementGrantInput) {
    const db = getDb()
    await applyEntitlementGrant(db.collection('entitlements') as unknown as EntitlementsCollection, input)
}

export async function getEntitlement(email: string) {
    const db = getDb()
    const doc = await db.collection<EntitlementDoc>('entitlements').findOne({ email: email.toLowerCase() })
    return selectEntitlement(doc)
}

export async function recordPaymentEvent(input: {
    eventId?: string
    paymentId?: string
    orderId?: string
    subscriptionId?: string
    type: string
    status?: string
    raw: unknown
}): Promise<boolean> {
    // Returns false if duplicate (idempotent), true if newly recorded.
    const db = getDb()
    const key = input.eventId ?? `${input.type}:${input.paymentId ?? input.orderId ?? input.subscriptionId ?? Date.now()}`
    try {
        await db.collection('payment_events').insertOne({
            key,
            ...input,
            createdAt: new Date()
        })
        return true
    } catch (err: unknown) {
        if (err && typeof err === 'object' && 'code' in err && err.code === 11000) {
            return false
        }
        throw err
    }
}

// Removes a dedupe key so a webhook whose side effect failed can be
// redelivered and reprocessed (see processWebhook — the key is written before
// the effects, so a failure must unpublish it or Razorpay's retry would dedupe
// past the failure). Idempotent: deleting a missing key is a no-op.
export async function deletePaymentEvent(key: string): Promise<void> {
    const db = getDb()
    await db.collection('payment_events').deleteOne({ key })
}
