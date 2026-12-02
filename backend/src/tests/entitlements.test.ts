import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildEntitlementGrant, selectEntitlement } from '../utils/entitlements'

describe('tier-scoped entitlements', () => {
    it('writes a grant inside its own tier so another tier cannot overwrite it', () => {
        const now = new Date('2026-12-02T17:00:00Z')
        const write = buildEntitlementGrant({
            email: 'Buyer@Example.com',
            tier: 'pro',
            razorpayPaymentId: 'pay_1',
            razorpaySubscriptionId: 'sub_1'
        }, now)
        assert.deepStrictEqual(write.filter, { email: 'buyer@example.com' })
        assert.equal(write.update.$set.tier, undefined)
        assert.equal((write.update.$set['tiers.pro'] as { status?: string }).status, 'active')
        assert.equal(write.update.$set['tiers.verified'], undefined)
    })

    it('selects the highest active tier when one email holds several paid tiers', () => {
        const selected = selectEntitlement({
            email: 'buyer@example.com',
            tiers: {
                verified: { status: 'active', updatedAt: new Date('2026-12-01T00:00:00Z') },
                pro: { status: 'active', updatedAt: new Date('2026-12-02T00:00:00Z') }
            }
        })
        assert.equal(selected?.tier, 'pro')
        assert.equal(selected?.status, 'active')
    })

    it('still reads a legacy single-tier document', () => {
        const selected = selectEntitlement({
            email: 'buyer@example.com',
            tier: 'verified',
            status: 'active',
            updatedAt: new Date('2026-12-01T00:00:00Z')
        })
        assert.equal(selected?.tier, 'verified')
    })
})
