import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    applyEntitlementGrant,
    applyEntitlementRevoke,
    buildEntitlementGrant,
    buildEntitlementRevoke,
    selectEntitlement,
    type EntitlementDoc,
    type EntitlementsCollection,
    type EntitlementWrite,
} from '../utils/entitlements';

/** The entitlement upsert applied to one document, the way Mongo would apply it. */
function setDeep(doc: Record<string, unknown>, path: string, value: unknown) {
    const parts = path.split('.');
    let target = doc;
    for (const part of parts.slice(0, -1)) {
        const next = target[part];
        if (!next || typeof next !== 'object' || Array.isArray(next)) {
            target[part] = {};
        }
        target = target[part] as Record<string, unknown>;
    }
    target[parts[parts.length - 1]] = value;
}

class MemoryEntitlements implements EntitlementsCollection {
    doc: EntitlementDoc | null = null;

    async findOne(): Promise<EntitlementDoc | null> {
        return this.doc;
    }

    async updateOne(
        _filter: EntitlementWrite['filter'],
        update: EntitlementWrite['update'],
        options: EntitlementWrite['options'] = { upsert: true },
    ): Promise<unknown> {
        // A revoke must never create a row: a refund for an address we never granted would
        // otherwise write a phantom 'refunded' document. Mirror Mongo's upsert:false.
        if (this.doc === null && !options.upsert) return { matchedCount: 0 };
        const inserting = this.doc === null;
        const next: Record<string, unknown> = { ...(this.doc ?? {}) };
        if (inserting) {
            for (const [path, value] of Object.entries(update.$setOnInsert)) setDeep(next, path, value);
        }
        for (const [path, value] of Object.entries(update.$set)) setDeep(next, path, value);
        this.doc = next as EntitlementDoc;
        return { matchedCount: 1 };
    }
}

describe('entitlement grants never lower a paid tier', () => {
    it('keeps pro when a pro subscriber then buys the verified badge', async () => {
        const store = new MemoryEntitlements();
        await applyEntitlementGrant(store, {
            email: 'Buyer@Example.com',
            tier: 'pro',
            razorpaySubscriptionId: 'sub_pro',
        });
        await applyEntitlementGrant(store, {
            email: 'buyer@example.com',
            tier: 'verified',
            razorpayPaymentId: 'pay_verified',
        });
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'pro', 'the higher paid tier survives');
        assert.strictEqual(
            store.doc?.tiers?.pro?.razorpaySubscriptionId,
            'sub_pro',
            'the subscription id is not erased',
        );
    });

    it('reaches pro whichever order the two purchases arrive in', async () => {
        const store = new MemoryEntitlements();
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'verified' });
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'pro' });
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'pro', 'an upgrade still applies');
    });

    it('still allows a team upgrade', async () => {
        const store = new MemoryEntitlements();
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'pro' });
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'team' });
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'team');
    });

    it('composes two first purchases applied to one empty row, whichever order they land in', async () => {
        for (const order of ['pro-first', 'verified-first'] as const) {
            const store = new MemoryEntitlements();
            const pro = { email: 'buyer@example.com', tier: 'pro' as const, razorpaySubscriptionId: 'sub_pro' };
            const verified = {
                email: 'buyer@example.com',
                tier: 'verified' as const,
                razorpayPaymentId: 'pay_verified',
            };
            const grants = order === 'pro-first' ? [pro, verified] : [verified, pro];
            await applyEntitlementGrant(store, grants[0]);
            await applyEntitlementGrant(store, grants[1]);
            assert.strictEqual(selectEntitlement(store.doc)?.tier, 'pro', `${order}: the higher paid tier survives`);
            assert.strictEqual(
                store.doc?.tiers?.verified?.razorpayPaymentId,
                'pay_verified',
                `${order}: the badge is still recorded`,
            );
        }
    });

    // This is the real concurrent-first-purchase shape: the loser of the unique-email insert gets
    // 11000 and must land on the winner's row instead of inserting a second document. A barrier
    // across `findOne` would not test this — the grant no longer reads the row before writing.
    it('retries an upsert collision so neither first purchase is dropped', async () => {
        class CollidingEntitlements extends MemoryEntitlements {
            private collided = false;

            override async updateOne(
                filter: EntitlementWrite['filter'],
                update: EntitlementWrite['update'],
            ): Promise<unknown> {
                if (!this.collided) {
                    this.collided = true;
                    this.doc = {
                        email: filter.email,
                        tiers: { verified: { status: 'active', razorpayPaymentId: 'pay_verified' } },
                    };
                    const err = new Error('duplicate key') as Error & { code: number };
                    err.code = 11000;
                    throw err;
                }
                return super.updateOne(filter, update);
            }
        }

        const store = new CollidingEntitlements();
        await applyEntitlementGrant(store, {
            email: 'buyer@example.com',
            tier: 'pro',
            razorpaySubscriptionId: 'sub_pro',
        });
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'pro');
        assert.strictEqual(
            store.doc?.tiers?.verified?.razorpayPaymentId,
            'pay_verified',
            'the winning concurrent purchase survives',
        );
    });

    it('writes the requested tier when there is no higher row', () => {
        const write = buildEntitlementGrant({
            email: 'buyer@example.com',
            tier: 'verified',
            razorpayPaymentId: 'pay_1',
        });
        assert.strictEqual(write.update.$set['tiers.verified.status'], 'active');
        assert.strictEqual(write.update.$set['tiers.verified.razorpayPaymentId'], 'pay_1');
        assert.strictEqual(write.update.$set.tier, undefined, 'no unconditional flat tier write remains');
    });
});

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
        });
        assert.strictEqual(selected?.tier, 'team', 'the legacy field takes part in the comparison');
    });

    it('picks the highest active tier in the modern tiers map', () => {
        const selected = selectEntitlement({
            email: 'buyer@example.com',
            tiers: {
                verified: { status: 'active' },
                pro: { status: 'active' },
            },
        });
        assert.strictEqual(selected?.tier, 'pro');
    });

    it('ignores an inactive tier and keeps a legacy row readable', () => {
        const selected = selectEntitlement({
            email: 'buyer@example.com',
            tier: 'verified',
            status: 'active',
            tiers: { pro: { status: 'inactive' } },
        });
        assert.strictEqual(selected?.tier, 'verified');
    });

    // A row can carry both homes for one tier: the flat field written before the per-tier map, and
    // the map record written since. The map is the newer truth, so a refund there must beat a stale
    // flat 'active' — otherwise a refunded Team buyer keeps reading as paid forever.
    it('lets the per-tier record beat a stale flat tier for the same tier', () => {
        const refunded = selectEntitlement({
            email: 'buyer@example.com',
            tier: 'team',
            status: 'active',
            tiers: { team: { status: 'refunded' } },
        });
        assert.strictEqual(refunded, null, 'a refunded team row is not a paid tier');

        const cancelled = selectEntitlement({
            email: 'buyer@example.com',
            tier: 'team',
            status: 'active',
            tiers: { team: { status: 'cancelled' } },
        });
        assert.strictEqual(cancelled, null, 'a cancelled team row is not a paid tier');
    });

    it('falls back to a lower active tier when the flat tier was refunded in its own record', () => {
        const selected = selectEntitlement({
            email: 'buyer@example.com',
            tier: 'team',
            status: 'active',
            tiers: {
                team: { status: 'refunded' },
                verified: { status: 'active' },
            },
        });
        assert.strictEqual(selected?.tier, 'verified', 'the refunded team slot does not outrank a live badge');
    });

    it('does not resurrect a refunded tier when a lower tier is granted afterwards', () => {
        const doc: EntitlementDoc = {
            email: 'buyer@example.com',
            tier: 'team',
            status: 'active',
            tiers: { team: { status: 'refunded' } },
        };
        const verifiedGrant = buildEntitlementGrant({ email: 'buyer@example.com', tier: 'verified' });
        for (const [path, value] of Object.entries(verifiedGrant.update.$set))
            setDeep(doc as Record<string, unknown>, path, value);
        assert.strictEqual(selectEntitlement(doc)?.tier, 'verified', 'the refunded team stays refunded');
    });

    // The branch this covers is the fallback: no active state anywhere. A legacy row that never
    // recorded a status is still readable; a row whose status says refunded is not a paid tier.
    it('returns null for a row whose flat status is no longer active', () => {
        const refunded = selectEntitlement({ email: 'buyer@example.com', tier: 'pro', status: 'refunded' });
        assert.strictEqual(refunded, null);
        const cancelled = selectEntitlement({ email: 'buyer@example.com', tier: 'team', status: 'cancelled' });
        assert.strictEqual(cancelled, null);
    });

    it('still reads a legacy row that carries no status at all', () => {
        const selected = selectEntitlement({ email: 'buyer@example.com', tier: 'pro' });
        assert.strictEqual(selected?.tier, 'pro');
        assert.strictEqual(selected?.status, undefined);
    });
});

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
        );
        assert.strictEqual(write.filter.email, 'buyer@example.com');
        assert.strictEqual(write.options.upsert, false, 'a refund must never create an entitlement row');
        assert.strictEqual(write.update.$set['tiers.team.status'], 'refunded');
        assert.strictEqual(write.update.$set['tiers.team.razorpayRefundId'], 'rfnd_1');
        assert.strictEqual(write.update.$set['tiers.team.razorpayPaymentId'], 'pay_TEAM1');
        assert.deepStrictEqual(write.update.$set['tiers.team.updatedAt'], new Date('2026-12-04T05:00:00Z'));
        assert.deepStrictEqual(write.update.$setOnInsert, {}, 'a revoke prepares no insert fields');
    });

    it('takes the tier back: a refunded team row stops reading as paid', async () => {
        const store = new MemoryEntitlements();
        await applyEntitlementGrant(store, {
            email: 'buyer@example.com',
            tier: 'team',
            razorpayPaymentId: 'pay_TEAM1',
        });
        assert.strictEqual(selectEntitlement(store.doc)?.tier, 'team');

        await applyEntitlementRevoke(store, {
            email: 'buyer@example.com',
            tier: 'team',
            reason: 'refunded',
            razorpayPaymentId: 'pay_TEAM1',
            razorpayRefundId: 'rfnd_1',
        });
        assert.strictEqual(selectEntitlement(store.doc), null, 'the refunded team is not a paid tier');
    });

    it('leaves a lower tier the same buyer still holds', async () => {
        const store = new MemoryEntitlements();
        await applyEntitlementGrant(store, { email: 'buyer@example.com', tier: 'verified' });
        await applyEntitlementGrant(store, {
            email: 'buyer@example.com',
            tier: 'team',
            razorpaySubscriptionId: 'sub_T1',
        });

        await applyEntitlementRevoke(store, {
            email: 'buyer@example.com',
            tier: 'team',
            reason: 'cancelled',
            razorpaySubscriptionId: 'sub_T1',
        });
        assert.strictEqual(
            selectEntitlement(store.doc)?.tier,
            'verified',
            'the badge the buyer paid for separately survives',
        );
        assert.strictEqual(store.doc?.tiers?.team?.status, 'cancelled');
    });

    it('writes nothing for an address that never held the tier', async () => {
        const store = new MemoryEntitlements();
        await applyEntitlementRevoke(store, { email: 'nobody@example.com', tier: 'pro', reason: 'refunded' });
        assert.strictEqual(store.doc, null, 'no phantom refunded row for an unknown payment');
    });
});
