import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createWatchesRouter, type WatchesDb } from '../routes/watches'
import { SITE_SCANS_COLLECTION } from '../utils/sites'
import { WATCHES_COLLECTION } from '../utils/watches'

type Row = Record<string, unknown>
const matches = (row: Row, filter: Row) => Object.entries(filter).every(([key, value]) => row[key] === value)

describe('watch confirmation inbox cap', () => {
    it('saves the watch and answers normally without mailing over the cap', async () => {
        const stores = new Map<string, Row[]>([
            [SITE_SCANS_COLLECTION, [{ host: 'example.com' }]],
            [WATCHES_COLLECTION, []],
        ])
        const db = {
            collection(name: string) {
                const rows = stores.get(name) ?? []
                stores.set(name, rows)
                return {
                    find: (filter: Row) => ({ toArray: async () => rows.filter((row) => matches(row, filter)) }),
                    findOne: async (filter: Row) => rows.find((row) => matches(row, filter)) ?? null,
                    countDocuments: async (filter: Row) => rows.filter((row) => matches(row, filter)).length,
                    updateOne: async (filter: Row, update: Row, options?: { upsert?: boolean }) => {
                        let row = rows.find((one) => matches(one, filter))
                        if (!row && options?.upsert) {
                            row = {
                                ...filter,
                                ...((update.$setOnInsert ?? {}) as Row),
                                ...((update.$set ?? {}) as Row),
                            }
                            rows.push(row)
                            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 }
                        }
                        if (row) Object.assign(row, (update.$set ?? {}) as Row)
                        return { matchedCount: row ? 1 : 0, modifiedCount: row ? 1 : 0 }
                    },
                    deleteOne: async (filter: Row) => {
                        const at = rows.findIndex((row) => matches(row, filter))
                        if (at >= 0) rows.splice(at, 1)
                        return { deletedCount: at >= 0 ? 1 : 0 }
                    },
                    createIndex: async () => 'unique',
                }
            },
        } as unknown as WatchesDb
        const sent: unknown[] = []
        let capChecks = 0
        const router = createWatchesRouter({
            db: async () => db,
            now: () => new Date('2026-12-10T00:00:00Z'),
            mayMailInbox: async (email) => {
                capChecks += 1
                assert.equal(email, 'reader@example.com')
                return false
            },
            sendEmail: async (mail) => { sent.push(mail); return { ok: true } },
        })
        const response = await router.request('/sites/example.com/watches', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-Watch-Key': '123e4567-e89b-42d3-a456-426614174000' },
            body: JSON.stringify({ watching: true, email: 'reader@example.com', alerts: { reviews: true } }),
        })
        const body = await response.json() as { ok?: boolean }
        assert.equal(response.status, 200)
        assert.equal(body.ok, true)
        assert.equal(capChecks, 1)
        assert.equal(sent.length, 0)
        const watches = stores.get(WATCHES_COLLECTION) ?? []
        assert.equal(watches.length, 1)
        assert.equal(watches[0].email, 'reader@example.com')
        assert.equal(watches[0].emailStatus, 'pending')
    })
})
