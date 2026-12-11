import { describe, it } from 'node:test'
import assert from 'node:assert'
import { generateScanId, type ScreenerAuditResult } from '../utils/screener'
import {
    SCREENER_REPORTS_COLLECTION,
    SCREENER_REPORT_TTL_SECONDS,
    buildScreenerReportDocument,
    extractScreenerAudit,
    findLatestScreenerReportByDomain,
    findScreenerReportById,
    persistScreenerReport,
    type ScreenerReportDocument,
    type ScreenerReportsCollection,
} from '../utils/screener-reports'
import { createScreenerRouter } from '../routes/screener'
import type { SiteScansCollection } from '../utils/sites'

function makeAudit(overrides: Partial<ScreenerAuditResult> = {}): ScreenerAuditResult {
    return {
        scanId: 'scan_abcdefghjkmn',
        url: 'https://astro.build/',
        domain: 'astro.build',
        status: 'complete',
        timestamp: '2026-12-11T11:04:00.000Z',
        durationMs: 618,
        scores: {
            overall: 94,
            performance: 96,
            accessibility: 98,
            bestPractices: 92,
            seo: 90,
        },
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
            description: 'Build fast content sites.',
            lang: 'en',
            charset: 'utf-8',
            canonical: 'https://astro.build/',
            ogTitle: 'Astro',
            ogDescription: 'Build fast content sites.',
            ogImage: 'https://astro.build/og.png',
            twitterCard: 'summary_large_image',
            hasJsonLd: true,
        },
        security: {
            isHttps: true,
            score: 95,
            headers: [
                {
                    name: 'Strict-Transport-Security (HSTS)',
                    present: true,
                    value: 'max-age=31536000; includeSubDomains',
                    status: 'pass',
                    description: 'Forces browsers to connect over encrypted HTTPS.',
                },
            ],
        },
        techStack: [
            { name: 'Astro', category: 'framework', confidence: 99 },
        ],
        findings: [
            {
                id: 'perf-fast-ttfb',
                category: 'performance',
                severity: 'pass',
                title: 'Blazing Fast Response Time (142ms)',
                description: 'The server responded quickly.',
            },
        ],
        ...overrides,
    }
}

class MemoryReportsCollection implements ScreenerReportsCollection {
    rows: ScreenerReportDocument[] = []

    async updateOne(
        filter: { scanId: string },
        update: { $setOnInsert: ScreenerReportDocument },
    ): Promise<unknown> {
        const exists = this.rows.some((row) => row.scanId === filter.scanId)
        if (!exists) {
            this.rows.push(update.$setOnInsert)
            return { matchedCount: 0, upsertedCount: 1 }
        }
        return { matchedCount: 1, upsertedCount: 0 }
    }

    async findOne(
        filter: Record<string, unknown>,
        options?: { sort?: Record<string, 1 | -1> }
    ): Promise<Record<string, unknown> | null> {
        let matches = this.rows.filter((row) => {
            if (typeof filter.scanId === 'string' && row.scanId !== filter.scanId) return false
            if (typeof filter.domain === 'string' && row.domain !== filter.domain) return false
            return true
        })
        if (options?.sort?.scannedAt === -1) {
            matches = [...matches].sort((a, b) => b.scannedAt.getTime() - a.scannedAt.getTime())
        }
        return (matches[0] as unknown as Record<string, unknown>) ?? null
    }
}

class MemorySiteScansCollection implements SiteScansCollection {
    rows: Record<string, unknown>[] = []

    async updateOne(
        filter: { host: string },
        update: { $set: Record<string, unknown>; $setOnInsert: Record<string, unknown> },
    ): Promise<unknown> {
        const idx = this.rows.findIndex((r) => r.host === filter.host)
        if (idx === -1) {
            this.rows.push({ ...update.$setOnInsert, ...update.$set })
        } else {
            this.rows[idx] = { ...this.rows[idx], ...update.$set }
        }
        return { ok: 1 }
    }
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

    it('defines a 90-day TTL retention constant for screener_reports', () => {
        assert.strictEqual(SCREENER_REPORTS_COLLECTION, 'screener_reports')
        assert.strictEqual(SCREENER_REPORT_TTL_SECONDS, 90 * 24 * 60 * 60)
    })
})

describe('screener_reports persistence', () => {
    it('builds normalized documents and extracts valid audits', () => {
        const now = new Date('2026-12-11T12:00:00.000Z')
        const doc = buildScreenerReportDocument(makeAudit({ domain: 'ASTRO.BUILD.' }), now)
        assert.strictEqual(doc.scanId, 'scan_abcdefghjkmn')
        assert.strictEqual(doc.domain, 'astro.build')
        assert.strictEqual(doc.createdAt.toISOString(), '2026-12-11T12:00:00.000Z')
        assert.strictEqual(doc.scannedAt.toISOString(), '2026-12-11T11:04:00.000Z')
        assert.strictEqual(extractScreenerAudit(doc as unknown as Record<string, unknown>)?.scanId, 'scan_abcdefghjkmn')
        assert.strictEqual(extractScreenerAudit(null), null)
        assert.strictEqual(extractScreenerAudit({ audit: { scanId: 123 } }), null)
    })

    it('preserves older snapshots while returning the latest report per domain', async () => {
        const col = new MemoryReportsCollection()
        const first = makeAudit({ scanId: 'scan_first1111111', timestamp: '2026-12-10T10:00:00.000Z' })
        const second = makeAudit({ scanId: 'scan_second222222', timestamp: '2026-12-11T10:00:00.000Z' })

        assert.strictEqual(await persistScreenerReport(col, first, new Date('2026-12-10T10:00:00.000Z')), true)
        assert.strictEqual(await persistScreenerReport(col, second, new Date('2026-12-11T10:00:00.000Z')), true)

        assert.strictEqual((await findScreenerReportById(col, 'scan_first1111111'))?.scanId, 'scan_first1111111')
        assert.strictEqual((await findScreenerReportById(col, 'scan_second222222'))?.scanId, 'scan_second222222')
        assert.strictEqual((await findLatestScreenerReportByDomain(col, 'ASTRO.BUILD'))?.scanId, 'scan_second222222')
    })
})

describe('screener routes', () => {
    it('returns persisted report from screener_reports after cache clear and warms scanCache', async () => {
        const reports = new MemoryReportsCollection()
        const siteScans = new MemorySiteScansCollection()
        const audit = makeAudit()

        const instance = createScreenerRouter({
            runAudit: async () => audit,
            getCollections: async () => ({ siteScans, screenerReports: reports }),
        })

        // Run scan -> persists to both site_scans and screener_reports
        const scanRes = await instance.router.request('/screener/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://astro.build' }),
        })
        assert.strictEqual(scanRes.status, 200)
        assert.strictEqual(siteScans.rows.length, 1)
        assert.strictEqual(reports.rows.length, 1)

        // Simulate restart / cache eviction
        instance.clearCache()
        assert.strictEqual(instance.getCacheSize(), 0)

        // GET /screener/report/:id falls back to screener_reports and warms cache
        const reportRes = await instance.router.request(`/screener/report/${audit.scanId}`)
        assert.strictEqual(reportRes.status, 200)
        const reportBody = (await reportRes.json()) as { ok: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(reportBody.ok, true)
        assert.strictEqual(reportBody.audit.scanId, audit.scanId)
        assert.strictEqual(reportBody.audit.scores.overall, 94)
        assert.strictEqual(reportBody.audit.security.headers.length, 1)
        assert.strictEqual(reportBody.audit.techStack.length, 1)
        assert.strictEqual(reportBody.audit.findings.length, 1)
        assert.strictEqual(reportBody.audit.timestamp, audit.timestamp)
        assert.strictEqual(instance.getCacheSize(), 1)

        // Clear cache again and verify GET /screener/domain/:domain falls back and warms cache
        instance.clearCache()
        assert.strictEqual(instance.getCacheSize(), 0)

        const domainRes = await instance.router.request('/screener/domain/astro.build')
        assert.strictEqual(domainRes.status, 200)
        const domainBody = (await domainRes.json()) as { ok: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(domainBody.ok, true)
        assert.strictEqual(domainBody.audit.scanId, audit.scanId)
        assert.strictEqual(instance.getCacheSize(), 1)
    })

    it('streams real stage progression over NDJSON while keeping plain JSON backward compatible', async () => {
        const reports = new MemoryReportsCollection()
        const siteScans = new MemorySiteScansCollection()
        const audit = makeAudit()

        const instance = createScreenerRouter({
            runAudit: async (_url, opts) => {
                await opts?.onStage?.({ stage: 'fetch', message: 'Fetching' })
                await opts?.onStage?.({ stage: 'tech', message: 'Tech' })
                await opts?.onStage?.({ stage: 'audit', message: 'Audit' })
                await opts?.onStage?.({ stage: 'report', message: 'Report' })
                return audit
            },
            getCollections: async () => ({ siteScans, screenerReports: reports }),
        })

        // NDJSON request
        const streamRes = await instance.router.request('/screener/scan', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Accept: 'application/x-ndjson',
            },
            body: JSON.stringify({ url: 'https://astro.build' }),
        })
        assert.strictEqual(streamRes.status, 200)
        assert.ok((streamRes.headers.get('content-type') ?? '').includes('application/x-ndjson'))
        const lines = (await streamRes.text()).trim().split('\n').map((line) => JSON.parse(line))
        assert.deepStrictEqual(lines.map((l) => l.type), ['stage', 'stage', 'stage', 'stage', 'complete'])
        assert.deepStrictEqual(lines.slice(0, 4).map((l) => l.stage), ['fetch', 'tech', 'audit', 'report'])
        assert.strictEqual(lines[4].ok, true)
        assert.strictEqual(lines[4].audit.scanId, audit.scanId)

        // Plain JSON request remains backward compatible
        const jsonRes = await instance.router.request('/screener/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://astro.build' }),
        })
        assert.strictEqual(jsonRes.status, 200)
        assert.ok((jsonRes.headers.get('content-type') ?? '').includes('application/json'))
        const jsonBody = (await jsonRes.json()) as { ok: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(jsonBody.ok, true)
        assert.strictEqual(jsonBody.audit.scanId, audit.scanId)
    })

    it('never fails a live scan when MongoDB persistence throws or times out', async () => {
        const audit = makeAudit()
        const instance = createScreenerRouter({
            runAudit: async () => audit,
            getCollections: async () => {
                throw new Error('mongo_unavailable')
            },
            storeTimeoutMs: 50,
        })

        const res = await instance.router.request('/screener/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://astro.build' }),
        })
        assert.strictEqual(res.status, 200)
        const body = (await res.json()) as { ok: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(body.ok, true)
        assert.strictEqual(body.audit.scanId, audit.scanId)
    })
})
