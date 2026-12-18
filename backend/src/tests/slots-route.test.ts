import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createSlotsRouter, type SlotsDb } from '../routes/slots';
import { SLOT_CAPACITY, type SlotAvailability } from '../utils/submit';

const FIXED_NOW = new Date('2026-12-15T12:00:00.000Z');

interface FakeSlotsDb extends SlotsDb {
    seenPipelines: Array<Record<string, unknown>[]>;
}

function fakeDb(rows: Array<{ _id: string; count: number }>): FakeSlotsDb {
    const seenPipelines: Array<Record<string, unknown>[]> = [];
    return {
        seenPipelines,
        collection: () => ({
            aggregate: <T>(pipeline: Record<string, unknown>[]) => {
                seenPipelines.push(pipeline);
                return {
                    toArray: async () => rows as unknown as T[],
                };
            },
        }),
    };
}

describe('GET /slots/availability', () => {
    it('defaults to 14 days and maps aggregation counts to taken/available slots', async () => {
        const db = fakeDb([
            { _id: '2026-12-15', count: 2 },
            { _id: '2026-12-17', count: 5 },
        ]);
        const router = createSlotsRouter({
            db: async () => db,
            now: () => FIXED_NOW,
        });

        const res = await router.request('/slots/availability');
        assert.equal(res.status, 200);

        const slots = (await res.json()) as SlotAvailability[];
        assert.equal(slots.length, 14);
        assert.equal(slots[0].date, '2026-12-15');
        assert.equal(slots[0].capacity, SLOT_CAPACITY);
        assert.equal(slots[0].taken, 2);
        assert.equal(slots[0].available, Math.max(0, SLOT_CAPACITY - 2));

        assert.equal(slots[1].date, '2026-12-16');
        assert.equal(slots[1].taken, 0);
        assert.equal(slots[1].available, SLOT_CAPACITY);

        // Over-capacity day clamps available to 0
        assert.equal(slots[2].date, '2026-12-17');
        assert.equal(slots[2].taken, 5);
        assert.equal(slots[2].available, 0);

        assert.equal(slots[13].date, '2026-12-28');

        // Verify aggregation window [$gte today, $lt end]
        assert.equal(db.seenPipelines.length, 1);
        assert.deepEqual(db.seenPipelines[0][0], {
            $match: { slotDate: { $gte: '2026-12-15', $lt: '2026-12-29' } },
        });
    });

    it('supports custom valid days values up to 60', async () => {
        const db = fakeDb([{ _id: '2026-12-16', count: 1 }]);
        const router = createSlotsRouter({
            db: async () => db,
            now: () => FIXED_NOW,
        });

        const res5 = await router.request('/slots/availability?days=5');
        assert.equal(res5.status, 200);
        const slots5 = (await res5.json()) as SlotAvailability[];
        assert.equal(slots5.length, 5);
        assert.equal(slots5[1].taken, 1);

        const res60 = await router.request('/slots/availability?days=60');
        assert.equal(res60.status, 200);
        const slots60 = (await res60.json()) as SlotAvailability[];
        assert.equal(slots60.length, 60);
    });

    it('rejects invalid days parameters (0, 61, negative, non-numeric, float) with 400', async () => {
        let dbCalled = false;
        const router = createSlotsRouter({
            db: async () => {
                dbCalled = true;
                return fakeDb([]);
            },
            now: () => FIXED_NOW,
        });

        for (const bad of ['0', '61', '-3', 'abc', '3.5']) {
            const res = await router.request(`/slots/availability?days=${encodeURIComponent(bad)}`);
            assert.equal(res.status, 400, `days=${bad} should return 400`);
            assert.deepEqual(await res.json(), { error: 'invalid_request' });
        }
        assert.equal(dbCalled, false);
    });

    it('returns 500 on database aggregation failure', async () => {
        const router = createSlotsRouter({
            db: async () => ({
                collection: () => ({
                    aggregate: () => ({
                        toArray: async () => {
                            throw new Error('Mongo aggregation failed');
                        },
                    }),
                }),
            }),
            now: () => FIXED_NOW,
        });

        const res = await router.request('/slots/availability?days=7');
        assert.equal(res.status, 500);
        assert.deepEqual(await res.json(), { error: 'server_error' });
    });
});
