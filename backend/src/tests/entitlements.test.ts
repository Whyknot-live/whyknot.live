import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    applyEntitlementGrant,
    applyEntitlementRevoke,
    buildEntitlementGrant,
    buildEntitlementRevoke,
    completePaymentEvent,
    EVENT_STALE_MS,
    PaymentEventBusyError,
    recordPaymentEvent,
    selectEntitlement,
    type EntitlementDoc,
    type EntitlementsCollection,
    type EntitlementWrite,
} from '../utils/entitlements'

/** The entitlement upsert applied to one document, the way Mongo would apply it. */
function setDeep(doc: Record<string, unknown>, path: string, value: unknown) {
    const parts = path.split('.')
    let target = doc
    for (const part of parts.slice(0, -1)) {
        const next = target[part]
        if (!next || typeof next !== 'object' || Array.isArray(next)) {
            target[part] = {}
        }
        target = target[part] as Record<string, unknown>
    }
    target[parts[parts.length - 1]] = value
}

class MemoryEntitlements implements EntitlementsCollection {
    doc: EntitlementDoc | null = null

    async findOne(): Promise<EntitlementDoc | null> {
        return this.doc
    }

    async updateOne(
        _filter: EntitlementWrite['filter'],
        update: EntitlementWrite['update'],
        options: EntitlementWrite['options'] = { upsert: true },
    ): Promise<unknown> {
        // A revoke must never create a row: a refund for an address we never granted would
        // otherwise write a phantom 'refunded' document. Mirror Mongo's upsert:false.
        if (this.doc === null && !options.upsert) return { matchedCount: 0 }
        const inserting = this.doc === null
        const next: Record<string, unknown> = { ...(this.doc ?? {}) }
        if (inserting) {
            for (const [path, value] of Object.entries(update.$setOnInsert)) setDeep(next, path, value)
        }
        for (const [path, value] of Object.entries(update.$set)) setDeep(next, path, value)
        this.doc = next as EntitlementDoc
        return { matchedCount: 1 }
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
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'pro', 'the higher paid tier survives')
        assert.strictEqual(store.doc?.tiers?.pro?.razorpaySubscriptionId, 'sub_pro', 'the subscription id is not erased')
    })

    it('reaches pro whichever order the two purchases arrive in', async () => {
        const store = new MemoryEntitlements()
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'verified' })
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'pro' })
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'pro', 'an upgrade still applies')
    })

    it('still allows a team upgrade', async () => {
        const store = new MemoryEntitlements()
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'pro' })
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'team' })
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'team')
    })

    it('composes two first purchases applied to one empty row, whichever order they land in', async () => {
        for (const order of ['pro-first', 'verified-first'] as const) {
            const store = new MemoryEntitlements()
            const pro = { email: 'buyer@example.com', tier: 'pro' as const, razorpaySubscriptionId: 'sub_pro' }
            const verified = { email: 'buyer@example.com', tier: 'verified' as const, razorpayPaymentId: 'pay_verified' }
            const grants = order === 'pro-first' ? [pro, verified] : [verified, pro]
            await applyEntitlementGrant(store, grants[0])
            await applyEntitlementGrant(store, grants[1])
            assert.strictEqual(selectEntitlement(store.doc)?.tier, 'pro', `${order}: the higher paid tier survives`)
            assert.strictEqual(store.doc?.tiers?.verified?.razorpayPaymentId, 'pay_verified', `${order}: the badge is still recorded`)
        }
    })

    // This is the real concurrent-first-purchase shape: the loser of the unique-email insert gets
    // 11000 and must land on the winner's row instead of inserting a second document. A barrier
    // across `findOne` would not test this — the grant no longer reads the row before writing.
    it('retries an upsert collision so neither first purchase is dropped', async () => {
        class CollidingEntitlements extends MemoryEntitlements {
            private collided = false

            override async updateOne(
                filter: EntitlementWrite['filter'],
                update: EntitlementWrite['update'],
            ): Promise<unknown> {
                if (!this.collided) {
                    this.collided = true
                    this.doc = {
                        email: filter.email,
                        tiers: { verified: { status: 'active', razorpayPaymentId: 'pay_verified' } },
                    }
                    const err = new Error('duplicate key') as Error & { code: number }
                    err.code = 11000
                    throw err
                }
                return super.updateOne(filter, update)
            }
        }

        const store = new CollidingEntitlements()
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'pro', razorpaySubscriptionId: 'sub_pro' })
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'pro')
        assert.strictEqual(store.doc?.tiers?.verified?.razorpayPaymentId, 'pay_verified', 'the winning concurrent purchase survives')
    })

    it('mirrors the same live tier and payment ids for the old flat-only version', () => {
        const write = buildEntitlementGrant({
            email: 'buyer@example.com',
            tier: 'verified',
            razorpayPaymentId: 'pay_1',
        })
        assert.strictEqual(write.update.$set['tiers.verified.status'], 'active')
        assert.strictEqual(write.update.$set['tiers.verified.razorpayPaymentId'], 'pay_1')
        assert.strictEqual(write.update.$set.tier, 'verified')
        assert.strictEqual(write.update.$set.status, 'active')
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

    // A row can carry both homes for one tier: the flat field written before the per-tier map, and
    // the map record written since. The map is the newer truth, so a refund there must beat a stale
    // flat 'active' — otherwise a refunded Team buyer keeps reading as paid forever.
    it('lets the per-tier record beat a stale flat tier for the same tier', () => {
        const refunded = selectEntitlement({
            email: 'buyer@example.com',
            tier: 'team',
            status: 'active',
            tiers: { team: { status: 'refunded' } },
        })
        assert.strictEqual(refunded?.status, 'refunded', 'the old reader also sees that Team has ended')

        const cancelled = selectEntitlement({
            email: 'buyer@example.com',
            tier: 'team',
            status: 'active',
            tiers: { team: { status: 'cancelled' } },
        })
        assert.strictEqual(cancelled?.status, 'cancelled', 'the old reader also sees that Team has ended')
    })

    it('falls back to a lower active tier when the flat tier was refunded in its own record', () => {
        const selected = selectEntitlement({
            email: 'buyer@example.com',
            tier: 'team',
            status: 'active',
            tiers: {
                team: { status: 'refunded' },
                verified: { status: 'active' },
            },
        })
        assert.strictEqual(selected?.tier, 'verified', 'the refunded team slot does not outrank a live badge')
    })

    it('does not resurrect a refunded tier when a lower tier is granted afterwards', () => {
        const doc: EntitlementDoc = {
            email: 'buyer@example.com',
            tier: 'team',
            status: 'active',
            tiers: { team: { status: 'refunded' } },
        }
        const verifiedGrant = buildEntitlementGrant({ email: 'buyer@example.com', tier: 'verified' })
        for (const [path, value] of Object.entries(verifiedGrant.update.$set)) setDeep(doc as Record<string, unknown>, path, value)
        assert.strictEqual(selectEntitlement(doc)?.tier, 'verified', 'the refunded team stays refunded')
    })

    // The branch this covers is the fallback: no active state anywhere. A legacy row that never
    // recorded a status is still readable; a row whose status says refunded is not a paid tier.
    it('returns the last ended tier rather than a false active status', () => {
        const refunded = selectEntitlement({ email: 'buyer@example.com', tier: 'pro', status: 'refunded' })
        assert.strictEqual(refunded?.status, 'refunded')
        const cancelled = selectEntitlement({ email: 'buyer@example.com', tier: 'team', status: 'cancelled' })
        assert.strictEqual(cancelled?.status, 'cancelled')
    })

    it('still reads a legacy row that carries no status at all', () => {
        const selected = selectEntitlement({ email: 'buyer@example.com', tier: 'pro' })
        assert.strictEqual(selected?.tier, 'pro')
        assert.strictEqual(selected?.status, undefined)
    })
})

// A refunded or cancelled payment must take its tier back. Before this writer existed the
// document only ever moved towards 'active': a refund had nothing to record it, so a refunded
// Team buyer read as paid forever and every later charge re-activated the tier.
describe('a refund writes the tier back', () => {
    it('records refunded on the tier the payment bought, and never upserts', () => {
        const write = buildEntitlementRevoke(
            {
                email: 'Buyer@Example.com',
                tier: 'team',
                reason: 'refunded',
                razorpayPaymentId: 'pay_TEAM1',
                razorpayRefundId: 'rfnd_1',
            },
            new Date('2026-12-04T05:00:00Z'),
        )
        assert.strictEqual(write.filter.email, 'buyer@example.com')
        assert.strictEqual(write.options.upsert, false, 'a refund must never create an entitlement row')
        assert.strictEqual(write.update.$set['tiers.team.status'], 'refunded')
        assert.strictEqual(write.update.$set['tiers.team.razorpayRefundId'], 'rfnd_1')
        assert.strictEqual(write.update.$set['tiers.team.razorpayPaymentId'], 'pay_TEAM1')
        assert.deepStrictEqual(write.update.$set['tiers.team.updatedAt'], new Date('2026-12-04T05:00:00Z'))
        assert.deepStrictEqual(write.update.$setOnInsert, {}, 'a revoke prepares no insert fields')
    })

    it('takes the tier back: a refunded team row stops reading as paid', async () => {
        const store = new MemoryEntitlements()
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'team', razorpayPaymentId: 'pay_TEAM1' })
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'team')

        await applyEntitlementRevoke(store, {
            email: 'buyer@example.com',
            tier: 'team',
            reason: 'refunded',
            razorpayPaymentId: 'pay_TEAM1',
            razorpayRefundId: 'rfnd_1',
        })
        assert.strictEqual(selectEntitlement(store.doc)?.status, 'refunded', 'both readers see that Team ended')
        assert.strictEqual(store.doc?.status, 'refunded', 'the flat mirror cannot return refunded access')
    })

    it('leaves a lower tier the same buyer still holds', async () => {
        const store = new MemoryEntitlements()
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'verified' })
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'team', razorpaySubscriptionId: 'sub_T1' })

        await applyEntitlementRevoke(store, {
            email: 'buyer@example.com',
            tier: 'team',
            reason: 'cancelled',
            razorpaySubscriptionId: 'sub_T1',
        })
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'verified', 'the badge the buyer paid for separately survives')
        assert.strictEqual(store.doc?.tiers?.team?.status, 'cancelled')
    })

    it('writes nothing for an address that never held the tier', async () => {
        const store = new MemoryEntitlements()
        await applyEntitlementRevoke(store, { email: 'nobody@example.com', tier: 'pro', reason: 'refunded' })
        assert.strictEqual(store.doc, null, 'no phantom refunded row for an unknown payment')
    })

    it('a late cancellation cannot remove a newer subscription, while its own refund still can', async () => {
        const store = new MemoryEntitlements()
        await applyEntitlementGrant(store, {
            email: 'buyer@example.com', tier: 'team', razorpaySubscriptionId: 'sub_new', razorpayPaymentId: 'pay_new',
        })
        await applyEntitlementRevoke(store, {
            email: 'buyer@example.com', tier: 'team', reason: 'cancelled', razorpaySubscriptionId: 'sub_old',
        })
        assert.strictEqual(store.doc?.tiers?.team?.status, 'active')
        assert.strictEqual(store.doc?.razorpaySubscriptionId, 'sub_new')

        await applyEntitlementRevoke(store, {
            email: 'buyer@example.com', tier: 'team', reason: 'refunded',
            razorpaySubscriptionId: 'sub_new', razorpayPaymentId: 'pay_new',
        })
        assert.strictEqual(store.doc?.tiers?.team?.status, 'refunded')
        assert.strictEqual(store.doc?.status, 'refunded')
    })

    it('a late charge from the old subscription cannot take the pointer from a newer active one', async () => {
        const store = new MemoryEntitlements()
        const newerAt = new Date('2027-01-10T00:00:00Z')
        await applyEntitlementGrant(store, {
            email: 'buyer@example.com', tier: 'team', razorpaySubscriptionId: 'sub_new', razorpayChargedAt: newerAt,
        }, newerAt)
        await applyEntitlementGrant(store, {
            email: 'buyer@example.com', tier: 'team', razorpaySubscriptionId: 'sub_old',
            razorpayChargedAt: new Date('2027-01-09T00:00:00Z'),
        }, new Date('2027-01-11T00:00:00Z'))
        assert.strictEqual(store.doc?.razorpaySubscriptionId, 'sub_new')
        assert.strictEqual(store.doc?.tiers?.team?.razorpaySubscriptionId, 'sub_new')
    })

    it('preserves an old flat grant, and a later old write wins its tier when read again', async () => {
        const oldAt = new Date('2026-12-01T00:00:00Z')
        const store = new MemoryEntitlements()
        store.doc = {
            email: 'buyer@example.com', tier: 'team', status: 'active', razorpaySubscriptionId: 'sub_old', updatedAt: oldAt,
        }
        await applyEntitlementGrant(store, {
            email: 'buyer@example.com', tier: 'verified', razorpayPaymentId: 'pay_badge',
        }, new Date('2026-12-02T00:00:00Z'))
        assert.strictEqual(store.doc?.tiers?.team?.razorpaySubscriptionId, 'sub_old')
        assert.strictEqual(store.doc?.tier, 'team')

        store.doc.tier = 'team'
        store.doc.status = 'refunded'
        store.doc.razorpaySubscriptionId = null
        store.doc.updatedAt = new Date('2026-12-03T00:00:00Z')
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'verified')
        assert.strictEqual(store.doc.tiers?.team?.status, 'active', 'the read itself does not write')

        await applyEntitlementGrant(store, {
            email: 'buyer@example.com', tier: 'verified', razorpayPaymentId: 'pay_badge',
        }, new Date('2026-12-04T00:00:00Z'))
        assert.strictEqual(store.doc.tiers?.team?.status, 'refunded', 'the later old flat write wins while rolling forward')
    })
})

describe('a paid buyer is not forgotten when the server stops halfway', () => {
    it('lets a later delivery finish the work, and does finished work only once', async () => {
        const rows: Array<Record<string, unknown>> = []
        const fits = (row: Record<string, unknown>, filter: Record<string, unknown>) =>
            Object.entries(filter).every(([key, want]) => (want as { $exists?: boolean })?.$exists === false ? !(key in row) : row[key] === want)
        const db = { collection: () => ({
            insertOne: async (row: Record<string, unknown>) => {
                if (rows.some((one) => one.key === row.key)) throw Object.assign(new Error('duplicate'), { code: 11000 })
                rows.push({ ...row })
            },
            findOne: async (filter: Record<string, unknown>) => rows.find((row) => fits(row, filter)) ?? null,
            updateOne: async (filter: Record<string, unknown>, update: { $set: Record<string, unknown> }) => {
                const row = rows.find((one) => fits(one, filter))
                if (row) Object.assign(row, update.$set)
                return { modifiedCount: row ? 1 : 0 }
            },
        }) } as unknown as Parameters<typeof recordPaymentEvent>[1]
        const paid = { eventId: 'evt_1', type: 'payment.captured', raw: {} }
        assert.equal(await recordPaymentEvent(paid, db), true)
        await assert.rejects(recordPaymentEvent(paid, db), PaymentEventBusyError)
        rows[0].workingAt = new Date(Date.now() - EVENT_STALE_MS - 1)
        const both = await Promise.allSettled([recordPaymentEvent(paid, db), recordPaymentEvent(paid, db)])
        assert.equal(both.filter((one) => one.status === 'fulfilled' && one.value).length, 1, 'one delivery takes it over')
        await completePaymentEvent('evt_1', db)
        assert.equal(await recordPaymentEvent(paid, db), false)
        rows.push({ key: 'evt_old' })
        assert.equal(await recordPaymentEvent({ ...paid, eventId: 'evt_old' }, db), false, 'a row from the old version was finished')
    })
})
