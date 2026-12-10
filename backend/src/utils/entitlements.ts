import { getDb } from './mongo'

// Entitlements are the source of truth for paid tiers.
// Collections: entitlements, payment_orders, payment_events.

export type Tier = 'verified' | 'pro' | 'team'

export const TIER_PRECEDENCE: Record<Tier, number> = {
    verified: 1,
    pro: 2,
    team: 3
}

export interface EntitlementStore {
    findOne(filter: Record<string, unknown>): Promise<{ tier?: string; status?: string } | null>
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
        options?: { upsert?: boolean }
    ): Promise<unknown>
}

export function resolveEffectiveTier(
    existing: { tier?: string; status?: string } | null | undefined,
    incoming: Tier
): Tier {
    if (
        existing &&
        existing.status === 'active' &&
        (existing.tier === 'verified' || existing.tier === 'pro' || existing.tier === 'team')
    ) {
        if (TIER_PRECEDENCE[existing.tier] > TIER_PRECEDENCE[incoming]) {
            return existing.tier
        }
    }
    return incoming
}

export async function grantEntitlementWithStore(
    store: EntitlementStore,
    input: {
        email: string
        tier: Tier
        razorpayPaymentId?: string
        razorpayOrderId?: string
        razorpaySubscriptionId?: string
    }
): Promise<{ tier: Tier; downgradedPrevented: boolean }> {
    const email = input.email.toLowerCase()
    const existing = await store.findOne({ email })
    const effectiveTier = resolveEffectiveTier(existing, input.tier)
    if (effectiveTier !== input.tier) {
        return { tier: effectiveTier, downgradedPrevented: true }
    }
    const now = new Date()
    await store.updateOne(
        { email },
        {
            $set: {
                email,
                tier: effectiveTier,
                status: 'active',
                razorpayPaymentId: input.razorpayPaymentId ?? null,
                razorpayOrderId: input.razorpayOrderId ?? null,
                razorpaySubscriptionId: input.razorpaySubscriptionId ?? null,
                updatedAt: now
            },
            $setOnInsert: { createdAt: now }
        },
        { upsert: true }
    )
    return { tier: effectiveTier, downgradedPrevented: false }
}

export async function grantEntitlement(input: {
    email: string
    tier: Tier
    razorpayPaymentId?: string
    razorpayOrderId?: string
    razorpaySubscriptionId?: string
}) {
    const db = getDb()
    return grantEntitlementWithStore(db.collection('entitlements'), input)
}

export async function getEntitlement(email: string) {
    const db = getDb()
    return db.collection('entitlements').findOne({ email: email.toLowerCase() })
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
