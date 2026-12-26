import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createSlotsRouter, type SlotsDb } from '../routes/slots'
import { type SlotAvailability } from '../utils/submit'
import { isMonday } from '../utils/vote-rules'

const FIXED_NOW = new Date('2026-12-15T12:00:00.000Z')

interface FakeSlotsDb extends SlotsDb {
    seenPipelines: Array<Record<string, unknown>[]>
}

function fakeDb(rows: Array<{ _id: string; count: number }>): FakeSlotsDb {
    const seenPipelines: Array<Record<string, unknown>[]> = []
    return {
        seenPipelines,
        collection: () => ({
            aggregate: <T,>(pipeline: Record<string, unknown>[]) => {
                seenPipelines.push(pipeline)
                return {
                    toArray: async () => rows as unknown as T[],
                }
            },
        }),
    }
}

describe('GET /slots/availability', () => {
    it('defaults to 14 days and returns only uncapped Mondays with informational counts', async () => {
        const db = fakeDb([
            { _id: '2026-12-15', count: 100 },
            { _id: '2026-12-21', count: 2 },
            { _id: '2026-12-28', count: 5 },
        ])
        const router = createSlotsRouter({
            db: async () => db,
            now: () => FIXED_NOW,
        })

        const res = await router.request('/slots/availability')
        assert.equal(res.status, 200)

        const slots = (await res.json()) as SlotAvailability[]
        assert.deepEqual(
            slots.map((slot) => slot.date),
            ['2026-12-21', '2026-12-28'],
        )
        assert.ok(slots.every((slot) => isMonday(`${slot.date}T00:00:00Z`)))
        assert.ok(slots.every((slot) => slot.capacity === 0 && slot.available === 1))
        assert.deepEqual(slots.map((slot) => slot.taken), [2, 5])

        // The database window stays bounded even though free Mondays have no capacity limit.
        assert.equal(db.seenPipelines.length, 1)
        assert.deepEqual(db.seenPipelines[0][0], {
            $match: { slotDate: { $gte: '2026-12-15', $lt: '2026-12-29' } },
        })
    })

    it('supports custom valid days values and offers only the next eight Mondays for 60 days', async () => {
        const db = fakeDb([{ _id: '2026-12-21', count: 1 }])
        const router = createSlotsRouter({
            db: async () => db,
            now: () => FIXED_NOW,
        })

        const res5 = await router.request('/slots/availability?days=5')
        assert.equal(res5.status, 200)
        assert.deepEqual(await res5.json(), [])

        const res60 = await router.request('/slots/availability?days=60')
        assert.equal(res60.status, 200)
        const slots60 = (await res60.json()) as SlotAvailability[]
        assert.deepEqual(slots60.map((slot) => slot.date), [
            '2026-12-21',
            '2026-12-28',
            '2027-01-04',
            '2027-01-11',
            '2027-01-18',
            '2027-01-25',
            '2027-02-01',
            '2027-02-08',
        ])
        assert.equal(slots60[0].taken, 1)
        assert.ok(slots60.every((slot) => slot.available === 1))
    })

    it('offers exactly the eight valid submit Mondays on a Sunday too', async () => {
        const router = createSlotsRouter({
            db: async () => fakeDb([]),
            now: () => new Date('2026-12-20T12:00:00.000Z'),
        })
        const res = await router.request('/slots/availability?days=60')
        const slots = (await res.json()) as SlotAvailability[]
        assert.equal(slots.length, 8)
        assert.equal(slots[0].date, '2026-12-21')
        assert.equal(slots[7].date, '2027-02-07')
    })

    it('rejects invalid days parameters (0, 61, negative, non-numeric, float) with 400', async () => {
        let dbCalled = false
        const router = createSlotsRouter({
            db: async () => {
                dbCalled = true
                return fakeDb([])
            },
            now: () => FIXED_NOW,
        })

        for (const bad of ['0', '61', '-3', 'abc', '3.5']) {
            const res = await router.request(`/slots/availability?days=${encodeURIComponent(bad)}`)
            assert.equal(res.status, 400, `days=${bad} should return 400`)
            assert.deepEqual(await res.json(), { error: 'invalid_request' })
        }
        assert.equal(dbCalled, false)
    })

    it('returns 500 on database aggregation failure', async () => {
        const router = createSlotsRouter({
            db: async () => ({
                collection: () => ({
                    aggregate: () => ({
                        toArray: async () => {
                            throw new Error('Mongo aggregation failed')
                        },
                    }),
                }),
            }),
            now: () => FIXED_NOW,
        })

        const res = await router.request('/slots/availability?days=7')
        assert.equal(res.status, 500)
        assert.deepEqual(await res.json(), { error: 'server_error' })
    })
})
