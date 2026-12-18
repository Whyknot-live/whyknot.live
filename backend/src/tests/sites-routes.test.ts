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

    it('serves one site by the indexed host, not by an unindexed slug', async () => {
        // host and slug differ on purpose: the unique index is on `host`, and a lookup by `slug`
        // would answer here and be a full collection scan in production.
        const router = createSitesRouter({
            db: async () => fakeDb([storedRow({ host: 'linear.app', slug: 'linear-site' })]),
        })
        const found = await router.request('/sites/linear.app')
        assert.strictEqual(found.status, 200)
        const body = (await found.json()) as { ok: boolean; site: Record<string, unknown> }
        assert.strictEqual(body.ok, true)
        assert.strictEqual(body.site.slug, 'linear-site')
        assert.strictEqual('ownerEmail' in body.site, false)

        const bySlug = await router.request('/sites/linear-site')
        assert.strictEqual(bySlug.status, 404, 'the slug alone is not the lookup key')

        const missing = await router.request('/sites/never-scanned.example')
        assert.strictEqual(missing.status, 404)
        assert.deepStrictEqual(await missing.json(), { ok: false, sites: [] })
    })

    it('reports the raw row count so a dropped row cannot look like the end of the library', async () => {
        // One row cannot be a page (no slug). The page is short, but the store still returned a
        // full requested limit, so the builder must ask for the next page rather than stop.
        const rows = [storedRow(), storedRow({ slug: '', host: 'bad.example' }), storedRow({ slug: 'two.example', host: 'two.example' })]
        const router = createSitesRouter({ db: async () => fakeDb(rows) })
        const response = await router.request('/sites?limit=2')
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as { ok: boolean; sites: unknown[]; received: number; limit: number }
        assert.strictEqual(body.limit, 2)
        assert.strictEqual(body.received, 2, 'the store answered a full page')
        assert.strictEqual(body.sites.length, 1, 'the unrenderable row is dropped from the projection')
    })

    it('excludes latestAudit via MongoDB projection on both list and detail routes', async () => {
        const projections: Array<Record<string, 0 | 1> | undefined> = []
        const rows = [storedRow({ latestAudit: { scanId: 'scan_secret123456', findings: [{ id: 'f1' }] } })]
        const trackingDb: SitesDb = {
            collection: () => ({
                find: (_filter, options) => {
                    projections.push(options?.projection)
                    return {
                        sort: () => ({
                            skip: () => ({
                                limit: () => ({
                                    toArray: async () => rows,
                                }),
                            }),
                        }),
                    }
                },
                findOne: async (filter, options) => {
                    projections.push(options?.projection)
                    return rows.find((row) => row.host === filter.host) ?? null
                },
            }),
        }

        const router = createSitesRouter({ db: async () => trackingDb })

        const listRes = await router.request('/sites')
        assert.strictEqual(listRes.status, 200)
        const listText = await listRes.text()
        assert.strictEqual(listText.includes('latestAudit'), false)
        assert.strictEqual(listText.includes('scan_secret123456'), false)

        const detailRes = await router.request('/sites/linear.app')
        assert.strictEqual(detailRes.status, 200)
        const detailText = await detailRes.text()
        assert.strictEqual(detailText.includes('latestAudit'), false)
        assert.strictEqual(detailText.includes('scan_secret123456'), false)

        assert.deepStrictEqual(projections, [{ latestAudit: 0 }, { latestAudit: 0 }])
    })
})
