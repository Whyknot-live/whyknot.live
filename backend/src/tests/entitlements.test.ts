import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    applyEntitlementGrant,
    buildEntitlementGrant,
    selectEntitlement,
    type EntitlementDoc,
    type EntitlementsCollection,
    type EntitlementWrite,
} from '../utils/entitlements'

/** The entitlement upsert applied to one document, the way Mongo would apply it. */
class MemoryEntitlements implements EntitlementsCollection {
    doc: EntitlementDoc | null = null

    async findOne(): Promise<EntitlementDoc | null> {
        return this.doc
    }

    async updateOne(
        _filter: EntitlementWrite['filter'],
        update: EntitlementWrite['update'],
    ): Promise<unknown> {
        this.doc = { ...(this.doc ?? {}), ...update.$setOnInsert, ...update.$set } as EntitlementDoc
        return { matchedCount: this.doc ? 1 : 0 }
    }
}

describe('entitlement grants never lower a paid tier', () => {
    it('keeps pro when a pro subscriber then buys the verified badge', async () => {
        const store = new MemoryEntitlements()
        await applyEntitlementGrant(store, {
            email: 'Buyer@Example.com',
            tier: 'pro',
            razorpaySubscriptionId: 'sub_pro',
        })
        await applyEntitlementGrant(store, {
            email: 'buyer@example.com',
            tier: 'verified',
            razorpayPaymentId: 'pay_verified',
        })
        assert.strictEqual(store.doc?.tier, 'pro', 'the higher paid tier survives')
        assert.strictEqual(store.doc?.razorpaySubscriptionId, 'sub_pro', 'the subscription id is not erased')
    })

    it('reaches pro whichever order the two purchases arrive in', async () => {
        const store = new MemoryEntitlements()
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'verified' })
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'pro' })
        assert.strictEqual(store.doc?.tier, 'pro', 'an upgrade still applies')
    })

    it('still allows a team upgrade', async () => {
        const store = new MemoryEntitlements()
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'pro' })
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'team' })
        assert.strictEqual(store.doc?.tier, 'team')
    })

    it('writes the requested tier when there is no higher row', () => {
        const write = buildEntitlementGrant({
            email: 'buyer@example.com',
            tier: 'verified',
            razorpayPaymentId: 'pay_1',
        })
        assert.strictEqual(write.update.$set.tier, 'verified')
        assert.strictEqual(write.update.$set.razorpayPaymentId, 'pay_1')
    })
})

describe('selectEntitlement reads the legacy top-level tier', () => {
    it('keeps a legacy Team holder at Team after a lower tier is granted', () => {
        const selected = selectEntitlement({
            email: 'buyer@example.com',
            tier: 'team',
            status: 'active',
            updatedAt: new Date('2026-11-01T00:00:00Z'),
            tiers: {
                verified: { status: 'active', updatedAt: new Date('2026-12-02T00:00:00Z') },
            },
        })
        assert.strictEqual(selected?.tier, 'team', 'the legacy field takes part in the comparison')
    })

    it('picks the highest active tier in the modern tiers map', () => {
        const selected = selectEntitlement({
            email: 'buyer@example.com',
            tiers: {
                verified: { status: 'active' },
                pro: { status: 'active' },
            },
        })
        assert.strictEqual(selected?.tier, 'pro')
    })

    it('ignores an inactive tier and keeps a legacy row readable', () => {
        const selected = selectEntitlement({
            email: 'buyer@example.com',
            tier: 'verified',
            status: 'active',
            tiers: { pro: { status: 'inactive' } },
        })
        assert.strictEqual(selected?.tier, 'verified')
    })

    // The branch this covers is the fallback: no active state anywhere. A legacy row that never
    // recorded a status is still readable; a row whose status says refunded is not a paid tier.
    it('returns null for a row whose flat status is no longer active', () => {
        const refunded = selectEntitlement({ email: 'buyer@example.com', tier: 'pro', status: 'refunded' })
        assert.strictEqual(refunded, null)
        const cancelled = selectEntitlement({ email: 'buyer@example.com', tier: 'team', status: 'cancelled' })
        assert.strictEqual(cancelled, null)
    })

    it('still reads a legacy row that carries no status at all', () => {
        const selected = selectEntitlement({ email: 'buyer@example.com', tier: 'pro' })
        assert.strictEqual(selected?.tier, 'pro')
        assert.strictEqual(selected?.status, undefined)
    })
})
