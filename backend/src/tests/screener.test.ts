import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { extractBlock, readSource } from './guard-helpers'
import { generateScanId, type ScreenerAuditResult } from '../utils/screener'
import { createScreenerRouter, type ScreenerCollections } from '../routes/screener'
import type { ScreenerReportsCollection } from '../utils/screener-reports'
import type { SiteScansCollection } from '../utils/sites'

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

function createFakeScreenerCollections() {
    const rows: Record<string, unknown>[] = []
    let siteScanFindOneCalls = 0
    const siteScans: SiteScansCollection & {
        findOne(
            filter: Record<string, unknown>,
            options?: { projection?: Record<string, 0 | 1> }
        ): Promise<Record<string, unknown> | null>
    } = {
        updateOne: async (filter, update) => {
            const index = rows.findIndex((row) => row.host === filter.host)
            if (index === -1) {
                const setOnInsert = '$setOnInsert' in update ? update.$setOnInsert : {}
                rows.push({ ...setOnInsert, ...update.$set })
            } else {
                rows[index] = { ...rows[index], ...update.$set }
            }
            return { matchedCount: index === -1 ? 0 : 1 }
        },
        findOne: async (filter) => {
            siteScanFindOneCalls += 1
            const match = rows.find((row) => {
                if ('scanId' in filter) return row.scanId === filter.scanId
                if ('host' in filter) return row.host === filter.host
                return false
            })
            return match ? { latestAudit: match.latestAudit } : null
        },
    }
    const reports: ScreenerReportsCollection = {
        updateOne: async () => ({ matchedCount: 0, upsertedCount: 1 }),
        findOne: async () => null,
    }
    const collections: ScreenerCollections = { siteScans, reports }
    return { collections, rows, getFindOneCalls: () => siteScanFindOneCalls }
}

describe('screener utilities', () => {
    // M2 (T-080 review): a report link is public-by-link and now permanent, so the
    // id minted for a NEW scan must carry at least 128 bits from a CSPRNG. Old
    // 12-char ids already stored must still resolve on GET (back-compat read);
    // nothing here may validate the id format on the read path.
    it('generates unique scan IDs with prefix scan_ and 128-bit CSPRNG suffix', () => {
        const id1 = generateScanId()
        const id2 = generateScanId()
        assert.ok(id1.startsWith('scan_'))
        assert.ok(id2.startsWith('scan_'))
        assert.notStrictEqual(id1, id2)
        assert.strictEqual(id1.length, 5 + 32, 'scan_ + 32 hex chars (16 bytes = 128 bits)')
        assert.match(id1, /^scan_[0-9a-f]{32}$/)
        assert.match(id2, /^scan_[0-9a-f]{32}$/)
    })

    it('never mints colliding ids across a run', () => {
        const seen = new Set<string>()
        for (let i = 0; i < 200; i++) seen.add(generateScanId())
        assert.strictEqual(seen.size, 200)
    })

    const usesCsprngScanId = (source: string): boolean => {
        const region = extractBlock(source, 'export function generateScanId')
        if (!region) return false
        return region.includes('randomBytes') && !region.includes('Math.random')
    }

    it('mints ids from node:crypto randomBytes, never Math.random', () => {
        const source = readSource(import.meta.url, '../utils/screener.ts')
        assert.strictEqual(usesCsprngScanId(source), true, 'generateScanId must use randomBytes and never Math.random')
    })

    it('negative control: Math.random or commented-out randomBytes fails the CSPRNG guard', () => {
        assert.strictEqual(
            usesCsprngScanId('export function generateScanId() { return "scan_" + Math.random().toString(16) }'),
            false,
        )
        assert.strictEqual(
            usesCsprngScanId('export function generateScanId() { /* randomBytes */ return "scan_fixed" }'),
            false,
        )
    })
})

describe('screener report and domain persistence fallback', () => {
    it('loads full latestAudit from site_scans on report cache miss and warms the cache', async () => {
        const store = createFakeScreenerCollections()
        const audit = sampleAudit()

        // First router runs the scan and persists latestAudit into site_scans
        const writer = createScreenerRouter({
            collections: async () => store.collections,
            runAudit: async () => audit,
        })
        const scanRes = await writer.request('/screener/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://astro.build/' }),
        })
        assert.strictEqual(scanRes.status, 200)
        assert.strictEqual(store.rows.length, 1)

        // Fresh router simulates backend restart / cache eviction
        const reader = createScreenerRouter({
            collections: async () => store.collections,
            runAudit: async () => audit,
        })
        const callsBefore = store.getFindOneCalls()

        const reportRes = await reader.request(`/screener/report/${audit.scanId}`)
        assert.strictEqual(reportRes.status, 200)
        const reportBody = (await reportRes.json()) as { ok: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(reportBody.ok, true)
        assert.deepStrictEqual(reportBody.audit, audit)
        assert.strictEqual(store.getFindOneCalls(), callsBefore + 1)

        // Second request should hit the warmed cache without hitting MongoDB again
        const cachedRes = await reader.request(`/screener/report/${audit.scanId}`)
        assert.strictEqual(cachedRes.status, 200)
        assert.strictEqual(store.getFindOneCalls(), callsBefore + 1)
    })

    it('loads latestAudit from site_scans on domain cache miss and warms the cache', async () => {
        const store = createFakeScreenerCollections()
        const audit = sampleAudit({ scanId: 'scan_domainfallback' })

        const writer = createScreenerRouter({
            collections: async () => store.collections,
            runAudit: async () => audit,
        })
        await writer.request('/screener/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://astro.build/' }),
        })

        // Fresh router simulates backend restart / cache eviction
        const reader = createScreenerRouter({
            collections: async () => store.collections,
            runAudit: async () => audit,
        })
        const callsBefore = store.getFindOneCalls()

        const domainRes = await reader.request('/screener/domain/Astro.Build.')
        assert.strictEqual(domainRes.status, 200)
        const body = (await domainRes.json()) as { ok: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(body.ok, true)
        assert.deepStrictEqual(body.audit, audit)
        assert.strictEqual(store.getFindOneCalls(), callsBefore + 1)

        // Warmed cache serves subsequent domain request
        const cachedRes = await reader.request('/screener/domain/astro.build')
        assert.strictEqual(cachedRes.status, 200)
        assert.strictEqual(store.getFindOneCalls(), callsBefore + 1)
    })

    it('returns 404 when site_scans row is missing or lacks latestAudit', async () => {
        const store = createFakeScreenerCollections()
        store.rows.push({ host: 'legacy.example', scanId: 'scan_legacyrow123' })

        const router = createScreenerRouter({
            collections: async () => store.collections,
            runAudit: async () => sampleAudit(),
        })

        const legacyReport = await router.request('/screener/report/scan_legacyrow123')
        assert.strictEqual(legacyReport.status, 404)

        const missingDomain = await router.request('/screener/domain/unknown.example')
        assert.strictEqual(missingDomain.status, 404)
    })
})
