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
    tier?: Tier
    status?: string
    updatedAt?: Date
    tiers?: Partial<Record<Tier, EntitlementTierState>>
}

type EntitlementWrite = {
    filter: { email: string }
    update: {
        $set: Record<string, unknown>
        $setOnInsert: { createdAt: Date }
    }
    options: { upsert: true }
}

export function buildEntitlementGrant(input: EntitlementGrantInput, now = new Date()): EntitlementWrite {
    const email = input.email.toLowerCase()
    return {
        filter: { email },
        update: {
            $set: {
                email,
                [`tiers.${input.tier}`]: {
                    status: 'active',
                    razorpayPaymentId: input.razorpayPaymentId ?? null,
                    razorpayOrderId: input.razorpayOrderId ?? null,
                    razorpaySubscriptionId: input.razorpaySubscriptionId ?? null,
                    updatedAt: now
                },
                updatedAt: now
            },
            $setOnInsert: { createdAt: now }
        },
        options: { upsert: true }
    }
}

export async function grantEntitlement(input: EntitlementGrantInput) {
    const db = getDb()
    const write = buildEntitlementGrant(input)
    await db.collection('entitlements').updateOne(write.filter, write.update, write.options)
}

const tierRank: Record<Tier, number> = { verified: 1, pro: 2, team: 3 }

export function selectEntitlement(doc: EntitlementDoc | null) {
    if (!doc) return null
    let best: { tier: Tier; state: EntitlementTierState } | null = null
    for (const tier of ['verified', 'pro', 'team'] as const) {
        const state = doc.tiers?.[tier]
        if (state?.status === 'active' && (!best || tierRank[tier] > tierRank[best.tier])) {
            best = { tier, state }
        }
    }
    if (best) {
        return {
            ...doc,
            tier: best.tier,
            status: best.state.status ?? 'active',
            updatedAt: best.state.updatedAt ?? doc.updatedAt
        }
    }
    if (!doc.tier) return null
    return doc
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
