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
    consider(doc.tier, { status: doc.status, updatedAt: doc.updatedAt })
    if (bestTier !== null) {
        return {
            ...doc,
            tier: bestTier,
            status: bestState?.status ?? doc.status,
            updatedAt: bestState?.updatedAt ?? doc.updatedAt,
        }
    }
    // No active state anywhere. A legacy row that never recorded a status is still readable, but a
    // row whose status says refunded or cancelled is not a paid tier and must not read as one.
    if (!isTier(doc.tier)) return null
    return doc.status === undefined || doc.status === 'active' ? doc : null
}

/**
 * The write for one grant. On a sequential grant a lower tier never replaces a higher one, so a pro
 * subscriber who buys the ₹999 verified badge stays pro. Payment references are only written when
 * the caller supplies them, so a badge purchase cannot erase a subscription id.
 *
 * The comparison is against the row as `applyEntitlementGrant` read it, and the update carries no
 * compare-and-set of its own: two grants for one email that read the same row at the same moment can
 * lose the higher tier. This is not a concurrency-safe fence — an atomic conditional write is a
 * separate unit (the money review control reproduces the race).
 */
export function buildEntitlementGrant(
    input: EntitlementGrantInput,
    now = new Date(),
    current: EntitlementDoc | null = null,
): EntitlementWrite {
    const email = input.email.toLowerCase()
    const held = selectEntitlement(current)?.tier
    const tier = held && TIER_RANK[held] > TIER_RANK[input.tier] ? held : input.tier
    const payments: Record<string, string> = {}
    if (input.razorpayPaymentId) payments.razorpayPaymentId = input.razorpayPaymentId
    if (input.razorpayOrderId) payments.razorpayOrderId = input.razorpayOrderId
    if (input.razorpaySubscriptionId) payments.razorpaySubscriptionId = input.razorpaySubscriptionId
    return {
        filter: { email },
        update: {
            $set: {
                email,
                tier,
                status: 'active',
                ...payments,
                updatedAt: now,
            },
            $setOnInsert: { createdAt: now },
        },
        options: { upsert: true },
    }
}

/** Apply a grant to a collection. Split out so a test can drive it with an in-memory store. */
export async function applyEntitlementGrant(
    collection: EntitlementsCollection,
    input: EntitlementGrantInput,
    now = new Date(),
): Promise<EntitlementWrite> {
    const email = input.email.toLowerCase()
    const current = await collection.findOne({ email })
    const write = buildEntitlementGrant(input, now, current)
    await collection.updateOne(write.filter, write.update, write.options)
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
