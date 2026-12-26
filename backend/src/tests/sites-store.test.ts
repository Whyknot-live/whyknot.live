import { sign } from 'hono/jwt'
import { createAdminSitesRouter, type AdminSitesDb } from '../routes/admin-sites'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    buildSiteScanDocument,
    hostFromUrl,
    isRootUrl,
    persistSiteScan,
    siteScanReviewedScoreUpdate,
    siteScanUpsert,
    siteSlugFromHost,
    toPublicSite,
    type SiteScanScoreUpdate,
    type SiteScansCollection,
    type SiteScanUpsert,
    type StoredSiteScan,
} from '../utils/sites'
import { createSitesRouter, type SitesDb } from '../routes/sites'
import type { ScreenerAuditResult } from '../utils/screener'

/** A complete screener result, as `runScreenerAudit` builds one. */
function audit(overrides: Partial<ScreenerAuditResult> = {}): ScreenerAuditResult {
    return {
        scanId: 'scan_abcdefghjkmn',
        url: 'https://linear.app/',
        domain: 'linear.app',
        status: 'complete',
        timestamp: '2026-12-03T09:00:00.000Z',
        durationMs: 1200,
        scores: { overall: 91, performance: 88, accessibility: 94, bestPractices: 90, seo: 92 },
        metrics: {
            ttfbMs: 210,
            contentLengthBytes: 48210,
            domNodesEstimated: 1300,
            scriptsCount: 4,
            stylesheetsCount: 2,
            imagesCount: 7,
            imagesMissingAltCount: 0,
            linksCount: 40,
        },
        meta: {
            title: 'Linear - Plan and build products',
            description: 'Linear is a purpose-built tool for planning and building products.',
            lang: 'en',
            charset: 'utf-8',
            canonical: 'https://linear.app/',
            ogTitle: 'Linear',
            ogDescription: 'Plan and build products',
            ogImage: 'https://linear.app/og.png',
            twitterCard: 'summary_large_image',
            hasJsonLd: true,
        },
        security: {
            isHttps: true,
            headers: [],
            score: 95,
        },
        techStack: [
            { name: 'Next.js', category: 'framework', confidence: 0.9 },
            { name: 'Vercel', category: 'hosting', confidence: 0.8 },
            { name: 'Next.js', category: 'framework', confidence: 0.9 },
        ],
        findings: [],
        ...overrides,
    }
}

/** The upsert applied to a plain array, the way Mongo would apply it (including the unique host index). */
class MemoryCollection implements SiteScansCollection {
    rows: Record<string, unknown>[] = []

    private matches(
        row: Record<string, unknown>,
        filter: SiteScanUpsert['filter'] | SiteScanScoreUpdate['filter'],
    ): boolean {
        if (row.host !== filter.host) return false
        if (filter.reviewed === true) return row.reviewed === true
        return row.reviewed !== true && row.removed !== true
    }

    async updateOne(
        filter: SiteScanUpsert['filter'] | SiteScanScoreUpdate['filter'],
        update: SiteScanUpsert['update'] | SiteScanScoreUpdate['update'],
        options: SiteScanUpsert['options'] | SiteScanScoreUpdate['options'],
    ): Promise<unknown> {
        const index = this.rows.findIndex((row) => this.matches(row, filter))
        if (index === -1) {
            if (!options.upsert) {
                return { matchedCount: 0, upsertedCount: 0 }
            }
            const setOnInsert = '$setOnInsert' in update ? update.$setOnInsert : {}
            const nextRow = { ...setOnInsert, ...update.$set }
            if (this.rows.some((row) => row.host === nextRow.host)) {
                const err = new Error('E11000 duplicate key error') as Error & { code: number }
                err.code = 11000
                throw err
            }
            this.rows.push(nextRow)
            return { matchedCount: 0, upsertedCount: 1 }
        }
        this.rows[index] = { ...this.rows[index], ...update.$set }
        return { matchedCount: 1, upsertedCount: 0 }
    }
}

describe('site_scans document', () => {
    it('reads the host from the URL and uses it as the slug', () => {
        assert.strictEqual(hostFromUrl('https://Linear.App/pricing?x=1'), 'linear.app')
        assert.strictEqual(hostFromUrl('not a url'), null)
        assert.strictEqual(siteSlugFromHost('WWW.Linear.App.'), 'www.linear.app')
    })

    it('stores what the scan measured, deduplicated, and nothing it did not measure', () => {
        const doc = buildSiteScanDocument(audit(), new Date('2026-12-03T10:00:00.000Z'))
        assert.strictEqual(doc.host, 'linear.app')
        assert.strictEqual(doc.name, 'Linear - Plan and build products')
        assert.strictEqual(doc.stack.length, 2)
        assert.deepStrictEqual(doc.stack, ['Next.js', 'Vercel'])
        assert.strictEqual(doc.score, 91)
        assert.strictEqual(doc.accessibility, 94)
        assert.strictEqual(doc.verified, false)
        assert.strictEqual(doc.reviewed, false)
        assert.strictEqual(doc.category, null)
        assert.strictEqual(doc.screenshot, 'https://linear.app/og.png')
        assert.strictEqual(doc.scannedAt.toISOString(), '2026-12-03T10:00:00.000Z')
    })

    it('uses the host for a name when the page published no title', () => {
        const doc = buildSiteScanDocument(
            audit({ meta: { ...audit().meta, title: '   ', description: '' } }),
            new Date(),
        )
        assert.strictEqual(doc.name, 'linear.app')
        assert.strictEqual(doc.tagline, null)
    })

    // A hostile page can put `</script><script>alert(1)</script>` in its meta description. The
    // scanner keeps non-quote text, so the row must not carry a tag into a page or a JSON-LD script.
    it('strips angle brackets from text a scanned page controls', () => {
        const doc = buildSiteScanDocument(
            audit({
                meta: {
                    ...audit().meta,
                    title: 'Acme </title><script>x</script>',
                    description: '</script><script>alert(1)</script>',
                },
            }),
            new Date(),
        )
        assert.strictEqual(/[<>]/.test(doc.name), false)
        assert.strictEqual(/[<>]/.test(doc.tagline ?? ''), false)
        assert.ok((doc.tagline ?? '').includes('alert(1)'), 'the readable text is kept, the tags are not')
        // Negative control: the raw meta text does contain angle brackets.
        assert.strictEqual(/[<>]/.test('</script><script>alert(1)</script>'), true)
    })

    it('drops a screenshot that is not an http url', () => {
        const doc = buildSiteScanDocument(
            audit({ meta: { ...audit().meta, ogImage: 'javascript:alert(1)' } }),
            new Date(),
        )
        assert.strictEqual(doc.screenshot, null)
    })
})

describe('site scan upsert', () => {
    it('upserts by host: a second scan updates the row instead of duplicating it', async () => {
        const collection = new MemoryCollection()
        const first = new Date('2026-12-01T10:00:00.000Z')
        const second = new Date('2026-12-03T10:00:00.000Z')

        assert.strictEqual(await persistSiteScan(collection, audit(), first), true)
        assert.strictEqual(collection.rows.length, 1)

        assert.strictEqual(
            await persistSiteScan(
                collection,
                audit({ scores: { overall: 80, performance: 70, accessibility: 88, bestPractices: 85, seo: 90 } }),
                second,
            ),
            true,
        )
        assert.strictEqual(collection.rows.length, 1, 'the same host is one row')
        const row = collection.rows[0]
        assert.strictEqual(row.score, 80, 'the newest measured score wins')
        assert.strictEqual(row.createdAt instanceof Date && row.createdAt.toISOString(), first.toISOString())
        assert.strictEqual(row.scannedAt instanceof Date && row.scannedAt.toISOString(), second.toISOString())
    })

    it('never overwrites an editorial category on a rescan', () => {
        const op = siteScanUpsert(buildSiteScanDocument(audit(), new Date()))
        assert.strictEqual('category' in op.update.$set, false)
        assert.strictEqual(op.update.$setOnInsert.category, null)
        assert.strictEqual(op.update.$setOnInsert.host, 'linear.app')
        assert.strictEqual(op.options.upsert, true)
    })

    // A scan cannot verify a site; an approved domain claim can. A rescan that writes `verified`
    // into $set would silently take an admin's badge away.
    it('leaves an admin verification alone on a rescan', async () => {
        const collection = new MemoryCollection()
        const first = new Date('2026-12-01T10:00:00.000Z')
        const second = new Date('2026-12-03T10:00:00.000Z')
        assert.strictEqual(await persistSiteScan(collection, audit(), first), true)
        collection.rows[0].verified = true
        assert.strictEqual(await persistSiteScan(collection, audit(), second), true)
        assert.strictEqual(collection.rows[0].verified, true)

        const op = siteScanUpsert(buildSiteScanDocument(audit(), second))
        assert.strictEqual('verified' in op.update.$set, false)
        assert.strictEqual(op.update.$setOnInsert.verified, false)
    })

    // A scan is anonymous visitor input; an editor decides whether it is reviewed. A rescan must
    // neither set the flag nor erase a review an editor already gave.
    it('leaves the editorial review gate alone on a rescan', async () => {
        const collection = new MemoryCollection()
        const first = new Date('2026-12-01T10:00:00.000Z')
        const second = new Date('2026-12-03T10:00:00.000Z')
        assert.strictEqual(await persistSiteScan(collection, audit(), first), true)
        assert.strictEqual(collection.rows[0].reviewed, false, 'a new scan is unreviewed')
        collection.rows[0].reviewed = true
        assert.strictEqual(await persistSiteScan(collection, audit(), second), true)
        assert.strictEqual(collection.rows[0].reviewed, true, 'a rescan cannot un-review a row')

        const op = siteScanUpsert(buildSiteScanDocument(audit(), second))
        assert.strictEqual('reviewed' in op.update.$set, false, 'a scan never sets reviewed')
        assert.strictEqual(op.update.$setOnInsert.reviewed, false)
    })

    it('never brings back a site its owner had removed', async () => {
        const collection = new MemoryCollection()
        collection.rows.push({ host: 'linear.app', removed: true })
        await persistSiteScan(collection, audit(), new Date())
        assert.deepStrictEqual(collection.rows, [{ host: 'linear.app', removed: true }])
    })

    it('answers false instead of throwing when the store refuses the write', async () => {
        const failing: SiteScansCollection = {
            updateOne: async () => {
                throw new Error('write concern failed')
            },
        }
        assert.strictEqual(await persistSiteScan(failing, audit(), new Date()), false)
    })

    it('identifies root homepage URLs with or without trailing slash and rejects sub-paths and queries', () => {
        assert.strictEqual(isRootUrl('https://example.com'), true)
        assert.strictEqual(isRootUrl('https://example.com/'), true)
        assert.strictEqual(isRootUrl('http://example.com'), true)
        assert.strictEqual(isRootUrl('http://example.com/'), true)
        assert.strictEqual(isRootUrl('https://example.com/#top'), true)
        assert.strictEqual(isRootUrl('https://example.com/?q=1'), false)
        assert.strictEqual(isRootUrl('https://example.com?q=1'), false)
        assert.strictEqual(isRootUrl('https://example.com/?'), false)
        assert.strictEqual(isRootUrl('https://example.com/pricing'), false)
        assert.strictEqual(isRootUrl('https://example.com/inert-subpage?ref=inert'), false)
        assert.strictEqual(isRootUrl('javascript:alert(1)'), false)
        assert.strictEqual(isRootUrl('not a url'), false)
    })

    it('skips persistence for sub-path and query-string scans without touching a reviewed listing', async () => {
        const collection = new MemoryCollection()
        const homeAudit = audit({
            url: 'https://example.com',
            domain: 'example.com',
            scores: { overall: 95, performance: 95, accessibility: 95, bestPractices: 95, seo: 95 },
            meta: {
                ...audit().meta,
                title: 'Example Home',
                description: 'Canonical example homepage',
                ogImage: 'https://example.com/home-og.png',
            },
        })
        assert.strictEqual(
            await persistSiteScan(collection, homeAudit, new Date('2026-12-01T00:00:00.000Z')),
            true,
        )
        collection.rows[0].reviewed = true
        collection.rows[0].verified = true

        const subpageAudit = audit({
            url: 'https://example.com/inert-subpage?ref=inert',
            domain: 'example.com',
            scores: { overall: 35, performance: 35, accessibility: 35, bestPractices: 35, seo: 35 },
            meta: {
                ...audit().meta,
                title: 'Inert Subpage',
                description: 'Untrusted subpage copy',
                ogImage: 'https://example.com/subpage-og.png',
            },
        })
        assert.strictEqual(
            await persistSiteScan(collection, subpageAudit, new Date('2026-12-12T00:00:00.000Z')),
            false,
        )

        const queryAudit = audit({
            url: 'https://example.com/?q=1',
            domain: 'example.com',
            scores: { overall: 20, performance: 20, accessibility: 20, bestPractices: 20, seo: 20 },
            meta: {
                ...audit().meta,
                title: 'Query Variant',
            },
        })
        assert.strictEqual(
            await persistSiteScan(collection, queryAudit, new Date('2026-12-12T01:00:00.000Z')),
            false,
        )

        const fakeDb: SitesDb = {
            collection: () => ({
                find: () => ({
                    sort: () => ({
                        skip: () => ({
                            limit: () => ({
                                toArray: async () => collection.rows as StoredSiteScan[],
                            }),
                        }),
                    }),
                }),
                findOne: async (filter: Record<string, unknown>) =>
                    (collection.rows.find((row) => row.host === filter.host) as StoredSiteScan | undefined) ?? null,
            }),
        }
        const sitesRouter = createSitesRouter({ db: async () => fakeDb })
        const res = await sitesRouter.request('/sites/example.com')
        assert.strictEqual(res.status, 200)
        const body = (await res.json()) as {
            ok: boolean
            site: { url: string; name: string; tagline: string | null; screenshot: string | null; score: number; reviewed: boolean; verified: boolean }
        }
        assert.strictEqual(body.site.url, 'https://example.com')
        assert.strictEqual(body.site.name, 'Example Home')
        assert.strictEqual(body.site.tagline, 'Canonical example homepage')
        assert.strictEqual(body.site.screenshot, 'https://example.com/home-og.png')
        assert.strictEqual(body.site.score, 95)
        assert.strictEqual(body.site.reviewed, true)
        assert.strictEqual(body.site.verified, true)
    })

    it('protects canonical display fields of a reviewed listing on root-URL rescans while refreshing scores', async () => {
        const collection = new MemoryCollection()
        const first = new Date('2026-12-01T00:00:00.000Z')
        const second = new Date('2026-12-12T00:00:00.000Z')

        assert.strictEqual(
            await persistSiteScan(
                collection,
                audit({
                    url: 'https://example.com',
                    domain: 'example.com',
                    scores: { overall: 95, performance: 94, accessibility: 96, bestPractices: 95, seo: 95 },
                    meta: {
                        ...audit().meta,
                        title: 'Example Home',
                        description: 'Reviewed homepage copy',
                        ogImage: 'https://example.com/home-og.png',
                    },
                }),
                first,
            ),
            true,
        )
        collection.rows[0].reviewed = true
        collection.rows[0].verified = true

        assert.strictEqual(
            await persistSiteScan(
                collection,
                audit({
                    url: 'https://example.com/',
                    domain: 'example.com',
                    scores: { overall: 82, performance: 80, accessibility: 84, bestPractices: 81, seo: 83 },
                    meta: {
                        ...audit().meta,
                        title: 'Defaced Title',
                        description: 'Defaced tagline',
                        ogImage: 'https://example.com/defaced.png',
                    },
                }),
                second,
            ),
            true,
        )

        const row = collection.rows[0]
        assert.strictEqual(row.url, 'https://example.com')
        assert.strictEqual(row.name, 'Example Home')
        assert.strictEqual(row.tagline, 'Reviewed homepage copy')
        assert.strictEqual(row.screenshot, 'https://example.com/home-og.png')
        assert.strictEqual(row.reviewed, true)
        assert.strictEqual(row.verified, true)
        assert.strictEqual(row.score, 82)
        assert.strictEqual(row.performance, 80)
        assert.strictEqual(row.scannedAt instanceof Date && row.scannedAt.toISOString(), second.toISOString())

        const upsertOp = siteScanUpsert(buildSiteScanDocument(audit(), second))
        assert.deepStrictEqual(upsertOp.filter, { host: 'linear.app', reviewed: { $ne: true }, removed: { $ne: true } })

        const scoreOp = siteScanReviewedScoreUpdate(buildSiteScanDocument(audit(), second))
        assert.deepStrictEqual(scoreOp.filter, { host: 'linear.app', reviewed: true })
        assert.strictEqual('url' in scoreOp.update.$set, false)
        assert.strictEqual('name' in scoreOp.update.$set, false)
        assert.strictEqual('tagline' in scoreOp.update.$set, false)
        assert.strictEqual('screenshot' in scoreOp.update.$set, false)
    })

    it('upserts root URLs with or without trailing slash normally for unreviewed hosts', async () => {
        const collection = new MemoryCollection()
        const first = new Date('2026-12-01T00:00:00.000Z')
        const second = new Date('2026-12-02T00:00:00.000Z')

        assert.strictEqual(
            await persistSiteScan(
                collection,
                audit({
                    url: 'https://fresh.example',
                    domain: 'fresh.example',
                    meta: { ...audit().meta, title: 'Fresh v1' },
                }),
                first,
            ),
            true,
        )
        assert.strictEqual(collection.rows.length, 1)
        assert.strictEqual(collection.rows[0].name, 'Fresh v1')

        assert.strictEqual(
            await persistSiteScan(
                collection,
                audit({
                    url: 'https://fresh.example/',
                    domain: 'fresh.example',
                    meta: { ...audit().meta, title: 'Fresh v2' },
                }),
                second,
            ),
            true,
        )
        assert.strictEqual(collection.rows.length, 1)
        assert.strictEqual(collection.rows[0].name, 'Fresh v2')
    })
})

/** A stored row with fields the public must never see. */
function storedRow(overrides: Record<string, unknown> = {}): StoredSiteScan & Record<string, unknown> {
    return {
        host: 'linear.app',
        slug: 'linear.app',
        url: 'https://linear.app/',
        name: 'Linear',
        tagline: 'Plan and build products',
        category: 'Project tools',
        stack: ['Next.js', 'Vercel'],
        screenshot: 'https://linear.app/og.png',
        score: 91,
        performance: 88,
        accessibility: 94,
        seo: 92,
        bestPractices: 90,
        scanId: 'scan_abcdefghjkmn',
        scannedAt: new Date('2026-12-03T10:00:00.000Z'),
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
        verified: false,
        // Private: none of this may cross the public boundary.
        ownerEmail: 'owner@linear.app',
        token: 'claim_private_token',
        auditLog: { headers: { 'set-cookie': 'session=private' }, findings: [{ id: 'internal' }] },
        ...overrides,
    }
}

describe('toPublicSite', () => {
    it('returns only the whitelisted projection', () => {
        const site = toPublicSite(storedRow())
        assert.ok(site)
        assert.deepStrictEqual(Object.keys(site).sort(), [
            'accessibility',
            'addedAt',
            'bestPractices',
            'category',
            'credit',
            'editorNote',
            'goodToKnow',
            'name',
            'performance',
            'pictureTakenAt',
            'reviewed',
            'scannedAt',
            'score',
            'screenshot',
            'seo',
            'slug',
            'stack',
            'tagline',
            'url',
            'verified',
        ].sort())
    })

    it('never serialises a private field', () => {
        const serialised = JSON.stringify(toPublicSite(storedRow()))
        for (const secret of ['ownerEmail', 'owner@linear.app', 'token', 'claim_private_token', 'auditLog', 'set-cookie']) {
            assert.strictEqual(serialised.includes(secret), false, secret)
        }
        // Negative control: the same fixture spread through would leak, so this test can fail.
        const passthrough = JSON.stringify(storedRow())
        assert.strictEqual(passthrough.includes('ownerEmail'), true)
        assert.strictEqual(passthrough.includes('claim_private_token'), true)
    })

    it('refuses a row it cannot render as a page', () => {
        assert.strictEqual(toPublicSite(null), null)
        assert.strictEqual(toPublicSite(storedRow({ slug: '' })), null)
        assert.strictEqual(toPublicSite(storedRow({ name: '   ' })), null)
        assert.strictEqual(toPublicSite(storedRow({ url: undefined })), null)
    })

    it('reads a missing score as null, never as zero', () => {
        const site = toPublicSite(storedRow({ score: undefined, accessibility: undefined }))
        assert.ok(site)
        assert.strictEqual(site.score, null)
        assert.strictEqual(site.accessibility, null)
    })

    it('carries the review gate so a listing can say whether a human checked it', () => {
        assert.strictEqual(toPublicSite(storedRow())?.reviewed, false)
        assert.strictEqual(toPublicSite(storedRow({ reviewed: true }))?.reviewed, true)
        // Only a literal true is reviewed: a stray string must not open the gate.
        assert.strictEqual(toPublicSite(storedRow({ reviewed: 'true' }))?.reviewed, false)
    })
})

// Joined from sites-routes.test.ts
;(() => {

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
})
})()

// Joined from admin-sites.test.ts
;(() => {

const FIXTURES = {
    MONGODB_URI: 'mongodb://127.0.0.1:1',
    MONGODB_DB: 'whyknot_admin_sites_fixture',
    ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    ADMIN_JWT_SECRET: 'fixture-only-secret-at-least-32-characters',
}

async function withFixtures(run: () => Promise<void>): Promise<void> {
    const saved = new Map(Object.keys(FIXTURES).map((key) => [key, process.env[key]]))
    Object.assign(process.env, FIXTURES)
    try {
        await run()
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    }
}

async function adminCookie(): Promise<string> {
    const token = await sign(
        { sub: 'admin', exp: Math.floor(Date.now() / 1000) + 600 },
        process.env.ADMIN_JWT_SECRET as string,
    )
    return `adminToken=${token}`
}

function fakeDb(matchedCount: number, seen: Array<{ filter: unknown; update: unknown }> = []): AdminSitesDb {
    return {
        collection: () => ({
            updateOne: async (filter, update) => {
                seen.push({ filter, update })
                return { matchedCount }
            },
        }),
    }
}

describe('admin site review', () => {
    it('flips the review gate on the stored row and nothing else', async () => {
        await withFixtures(async () => {
            const seen: Array<{ filter: unknown; update: unknown }> = []
            const router = createAdminSitesRouter({ db: async () => fakeDb(1, seen) })
            const response = await router.request('/admin/sites/linear.app/review', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await adminCookie() },
                body: JSON.stringify({ reviewed: true }),
            })
            assert.strictEqual(response.status, 200)
            assert.deepStrictEqual(await response.json(), { ok: true, host: 'linear.app', reviewed: true })
            assert.deepStrictEqual(seen[0].filter, { host: 'linear.app' })
            const set = (seen[0].update as { $set: Record<string, unknown> }).$set
            assert.strictEqual(set.reviewed, true)
            assert.ok(set.reviewedAt instanceof Date)
            // The gate is the only field this route may touch.
            assert.deepStrictEqual(Object.keys(set).sort(), ['reviewed', 'reviewedAt'])
        })
    })

    it('can take a review back, and clears its day', async () => {
        await withFixtures(async () => {
            const seen: Array<{ filter: unknown; update: unknown }> = []
            const router = createAdminSitesRouter({ db: async () => fakeDb(1, seen) })
            const response = await router.request('/admin/sites/linear.app/review', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await adminCookie() },
                body: JSON.stringify({ reviewed: false }),
            })
            assert.strictEqual(response.status, 200)
            const set = (seen[0].update as { $set: Record<string, unknown> }).$set
            assert.strictEqual(set.reviewed, false)
            assert.strictEqual(set.reviewedAt, null)
        })
    })

    it('404s a host that is not in the store', async () => {
        await withFixtures(async () => {
            const router = createAdminSitesRouter({ db: async () => fakeDb(0) })
            const response = await router.request('/admin/sites/missing.example/review', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await adminCookie() },
                body: JSON.stringify({ reviewed: true }),
            })
            assert.strictEqual(response.status, 404)
        })
    })

    it('refuses an unauthenticated request and a non-boolean body', async () => {
        await withFixtures(async () => {
            const router = createAdminSitesRouter({ db: async () => fakeDb(1) })
            const unauthorised = await router.request('/admin/sites/linear.app/review', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ reviewed: true }),
            })
            assert.strictEqual(unauthorised.status, 401)

            const invalid = await router.request('/admin/sites/linear.app/review', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await adminCookie() },
                body: JSON.stringify({ reviewed: 'yes' }),
            })
            assert.strictEqual(invalid.status, 400)
        })
    })
})
})()
