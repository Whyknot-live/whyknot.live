import { describe, it } from 'node:test'
import assert from 'node:assert'
import { createSitesRouter, type SitesDb } from '../routes/sites'
import type { StoredSiteScan } from '../utils/sites'

/** A fake driver over plain rows, matching the query chain the routes use. */
function fakeDb(rows: StoredSiteScan[], fail = false): SitesDb {
    return {
        collection: () => ({
            find: () => ({
                sort: () => ({
                    skip: (skip: number) => ({
                        limit: (limit: number) => ({
                            toArray: async () => {
                                if (fail) throw new Error('store down')
                                return rows.slice(skip, skip + limit)
                            },
                        }),
                    }),
                }),
            }),
            // The route queries the indexed `host`, not the unindexed `slug`.
            findOne: async (filter: Record<string, unknown>) => {
                if (fail) throw new Error('store down')
                return rows.find((row) => row.host === filter.host) ?? null
            },
        }),
    }
}

/** A stored row with fields the public must never see. */
function storedRow(overrides: Record<string, unknown> = {}): StoredSiteScan & Record<string, unknown> {
    return {
        host: 'linear.app',
        slug: 'linear.app',
        url: 'https://linear.app/',
        name: 'Linear',
        tagline: 'Plan and build products',
        category: 'Project tools',
        stack: ['Next.js'],
        score: 91,
        performance: 88,
        scannedAt: new Date('2026-12-03T10:00:00.000Z'),
        verified: false,
        ownerEmail: 'owner@linear.app',
        token: 'claim_private_token',
        auditLog: { headers: { 'set-cookie': 'session=private' } },
        ...overrides,
    }
}

describe('public site routes', () => {
    it('lists stored sites without a private field, capped like the catalog', async () => {
        const rows = [storedRow(), storedRow({ slug: 'example.com', host: 'example.com', url: 'https://example.com/' })]
        const router = createSitesRouter({ db: async () => fakeDb(rows) })
        const response = await router.request('/sites?limit=500')
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as { ok: boolean; sites: unknown[]; limit: number }
        assert.strictEqual(body.ok, true)
        // One pass: no `total` field and no second count over the collection.
        assert.strictEqual(body.sites.length, 2)
        assert.strictEqual('total' in body, false)
        assert.strictEqual(body.limit, 60)
        const serialised = JSON.stringify(body)
        assert.strictEqual(serialised.includes('ownerEmail'), false)
        assert.strictEqual(serialised.includes('claim_private_token'), false)
        assert.strictEqual(serialised.includes('auditLog'), false)
    })

    it('answers { ok: false, sites: [] } when the store throws, never a throw', async () => {
        const router = createSitesRouter({ db: async () => fakeDb([], true) })
        const response = await router.request('/sites')
        assert.strictEqual(response.status, 503)
        assert.deepStrictEqual(await response.json(), { ok: false, sites: [] })
    })

    it('serves one site by slug and 404s an unknown one', async () => {
        const router = createSitesRouter({ db: async () => fakeDb([storedRow()]) })
        const found = await router.request('/sites/linear.app')
        assert.strictEqual(found.status, 200)
        const body = (await found.json()) as { ok: boolean; site: Record<string, unknown> }
        assert.strictEqual(body.ok, true)
        assert.strictEqual(body.site.slug, 'linear.app')
        assert.strictEqual('ownerEmail' in body.site, false)

        const missing = await router.request('/sites/never-scanned.example')
        assert.strictEqual(missing.status, 404)
        assert.deepStrictEqual(await missing.json(), { ok: false, sites: [] })
    })
})
