import { describe, it } from 'node:test'
import assert from 'node:assert'
import { generateScanId, type ScreenerAuditResult } from '../utils/screener'
import { createScreenerRouter, type ScreenerDb } from '../routes/screener'

function sampleAudit(overrides: Partial<ScreenerAuditResult> = {}): ScreenerAuditResult {
    return {
        scanId: 'scan_abcdefghjkmn',
        url: 'https://astro.build/',
        domain: 'astro.build',
        status: 'complete',
        timestamp: '2026-12-11T11:04:00.000Z',
        durationMs: 618,
        scores: { overall: 94, performance: 96, accessibility: 98, bestPractices: 92, seo: 90 },
        metrics: {
            ttfbMs: 142,
            contentLengthBytes: 39321,
            domNodesEstimated: 420,
            scriptsCount: 4,
            stylesheetsCount: 2,
            imagesCount: 12,
            imagesMissingAltCount: 0,
            linksCount: 46,
        },
        meta: {
            title: 'Astro',
            description: 'The web framework for content-driven websites.',
            lang: 'en',
            charset: 'utf-8',
            canonical: 'https://astro.build/',
            ogTitle: 'Astro',
            ogDescription: 'Build fast websites.',
            ogImage: 'https://astro.build/og.png',
            twitterCard: 'summary_large_image',
            hasJsonLd: true,
        },
        security: {
            isHttps: true,
            score: 95,
            headers: [
                {
                    name: 'Strict-Transport-Security',
                    present: true,
                    value: 'max-age=63072000; includeSubDomains; preload',
                    status: 'pass',
                    description: 'HSTS enabled',
                },
            ],
        },
        techStack: [{ name: 'Astro', category: 'framework', confidence: 0.95 }],
        findings: [
            {
                id: 'https',
                category: 'security',
                severity: 'pass',
                title: 'HTTPS enabled',
                description: 'Served over HTTPS.',
            },
        ],
        ...overrides,
    }
}

function createFakeScreenerDb() {
    const rows: Record<string, unknown>[] = []
    let findOneCalls = 0
    const db: ScreenerDb = {
        collection: () => ({
            updateOne: async (filter, update) => {
                const index = rows.findIndex((row) => row.host === filter.host)
                if (index === -1) {
                    rows.push({ ...update.$setOnInsert, ...update.$set })
                } else {
                    rows[index] = { ...rows[index], ...update.$set }
                }
                return { matchedCount: index === -1 ? 0 : 1 }
            },
            findOne: async (filter) => {
                findOneCalls += 1
                const match = rows.find((row) => {
                    if ('scanId' in filter) return row.scanId === filter.scanId
                    if ('host' in filter) return row.host === filter.host
                    return false
                })
                return match ? { latestAudit: match.latestAudit } : null
            },
        }),
    }
    return { db, rows, getFindOneCalls: () => findOneCalls }
}

describe('screener utilities', () => {
    it('generates unique scan IDs with prefix scan_', () => {
        const id1 = generateScanId()
        const id2 = generateScanId()
        assert.ok(id1.startsWith('scan_'))
        assert.ok(id2.startsWith('scan_'))
        assert.notStrictEqual(id1, id2)
        assert.strictEqual(id1.length, 17)
    })
})

describe('screener report and domain persistence fallback', () => {
    it('loads full latestAudit from site_scans on report cache miss and warms the cache', async () => {
        const store = createFakeScreenerDb()
        const scanCache = new Map<string, ScreenerAuditResult>()
        const domainLatestScan = new Map<string, string>()
        const audit = sampleAudit()

        const router = createScreenerRouter({
            db: async () => store.db,
            runAudit: async () => audit,
            scanCache,
            domainLatestScan,
        })

        // Run a scan so it persists to site_scans
        const scanRes = await router.request('/screener/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://astro.build/' }),
        })
        assert.strictEqual(scanRes.status, 200)
        assert.strictEqual(store.rows.length, 1)

        // Simulate backend restart / cache eviction
        scanCache.clear()
        domainLatestScan.clear()

        const reportRes = await router.request(`/screener/report/${audit.scanId}`)
        assert.strictEqual(reportRes.status, 200)
        const reportBody = (await reportRes.json()) as { ok: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(reportBody.ok, true)
        assert.deepStrictEqual(reportBody.audit, audit)
        assert.strictEqual(store.getFindOneCalls(), 1)

        // Second request should hit the warmed cache without hitting MongoDB again
        const cachedRes = await router.request(`/screener/report/${audit.scanId}`)
        assert.strictEqual(cachedRes.status, 200)
        assert.strictEqual(store.getFindOneCalls(), 1)
    })

    it('loads latestAudit from site_scans on domain cache miss and warms the cache', async () => {
        const store = createFakeScreenerDb()
        const scanCache = new Map<string, ScreenerAuditResult>()
        const domainLatestScan = new Map<string, string>()
        const audit = sampleAudit({ scanId: 'scan_domainfallback' })

        const router = createScreenerRouter({
            db: async () => store.db,
            runAudit: async () => audit,
            scanCache,
            domainLatestScan,
        })

        await router.request('/screener/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://astro.build/' }),
        })

        scanCache.clear()
        domainLatestScan.clear()

        const domainRes = await router.request('/screener/domain/Astro.Build.')
        assert.strictEqual(domainRes.status, 200)
        const body = (await domainRes.json()) as { ok: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(body.ok, true)
        assert.deepStrictEqual(body.audit, audit)
        assert.strictEqual(store.getFindOneCalls(), 1)

        // Warmed cache serves subsequent domain request
        const cachedRes = await router.request('/screener/domain/astro.build')
        assert.strictEqual(cachedRes.status, 200)
        assert.strictEqual(store.getFindOneCalls(), 1)
    })

    it('returns 404 when site_scans row is missing or lacks latestAudit', async () => {
        const store = createFakeScreenerDb()
        store.rows.push({ host: 'legacy.example', scanId: 'scan_legacyrow123' })

        const router = createScreenerRouter({
            db: async () => store.db,
            runAudit: async () => sampleAudit(),
        })

        const legacyReport = await router.request('/screener/report/scan_legacyrow123')
        assert.strictEqual(legacyReport.status, 404)

        const missingDomain = await router.request('/screener/domain/unknown.example')
        assert.strictEqual(missingDomain.status, 404)
    })
})
