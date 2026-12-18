import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { extractBlock, readSource } from './guard-helpers'
import { generateScanId, type ScreenerAuditResult } from '../utils/screener'
import {
    loadLatestScreenerReportByDomain,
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
        update: { $set: Record<string, unknown> },
    ): Promise<unknown> {
        const idx = this.rows.findIndex((row) => row.scanId === filter.scanId)
        const doc = update.$set as unknown as ScreenerReportDocument
        if (idx === -1) {
            this.rows.push(doc)
            return { matchedCount: 0, upsertedCount: 1 }
        }
        this.rows[idx] = { ...this.rows[idx], ...doc }
        return { matchedCount: 1, upsertedCount: 0 }
    }

    async findOne(
        filter: { scanId?: string; domain?: string },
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

describe('screener domain lookup and streaming routes', () => {
    it('returns the latest persisted report per domain on cache miss', async () => {
        const reports = new MemoryReportsCollection()
        const siteScans = new MemorySiteScansCollection()
        const first = makeAudit({ scanId: 'scan_first1111111', domain: 'ASTRO.BUILD.' })
        const second = makeAudit({ scanId: 'scan_second222222', domain: 'astro.build' })

        assert.strictEqual(await persistScreenerReport(reports, first, new Date('2026-12-10T10:00:00.000Z')), true)
        assert.strictEqual(await persistScreenerReport(reports, second, new Date('2026-12-11T10:00:00.000Z')), true)

        const loaded = await loadLatestScreenerReportByDomain(reports, 'ASTRO.BUILD')
        assert.strictEqual(loaded.kind, 'hit')
        if (loaded.kind === 'hit') {
            assert.strictEqual(loaded.audit.scanId, 'scan_second222222')
        }

        const router = createScreenerRouter({
            runAudit: async () => second,
            collections: async () => ({ siteScans, reports }),
        })
        const domainRes = await router.request('/screener/domain/ASTRO.BUILD')
        assert.strictEqual(domainRes.status, 200)
        const domainBody = (await domainRes.json()) as { ok: boolean; persisted: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(domainBody.ok, true)
        assert.strictEqual(domainBody.persisted, true)
        assert.strictEqual(domainBody.audit.scanId, 'scan_second222222')
    })

    it('streams real stage progression over NDJSON while keeping plain JSON backward compatible', async () => {
        const reports = new MemoryReportsCollection()
        const siteScans = new MemorySiteScansCollection()
        const audit = makeAudit()

        const router = createScreenerRouter({
            runAudit: async (_url, opts) => {
                await opts?.onStage?.({ stage: 'fetch', message: 'Fetching' })
                await opts?.onStage?.({ stage: 'tech', message: 'Tech' })
                await opts?.onStage?.({ stage: 'audit', message: 'Audit' })
                await opts?.onStage?.({ stage: 'report', message: 'Report' })
                return audit
            },
            collections: async () => ({ siteScans, reports }),
        })

        // NDJSON request
        const streamRes = await router.request('/screener/scan', {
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
        assert.strictEqual(lines[4].persisted, true)
        assert.strictEqual(lines[4].audit.scanId, audit.scanId)

        // Plain JSON request remains backward compatible
        const jsonRes = await router.request('/screener/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://astro.build' }),
        })
        assert.strictEqual(jsonRes.status, 200)
        assert.ok((jsonRes.headers.get('content-type') ?? '').includes('application/json'))
        const jsonBody = (await jsonRes.json()) as { ok: boolean; persisted: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(jsonBody.ok, true)
        assert.strictEqual(jsonBody.persisted, true)
        assert.strictEqual(jsonBody.audit.scanId, audit.scanId)
    })

    it('never fails a live scan when MongoDB persistence throws', async () => {
        const audit = makeAudit()
        const router = createScreenerRouter({
            runAudit: async () => audit,
            collections: async () => {
                throw new Error('mongo_unavailable')
            },
        })

        const res = await router.request('/screener/scan', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url: 'https://astro.build' }),
        })
        assert.strictEqual(res.status, 200)
        const body = (await res.json()) as { ok: boolean; persisted: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(body.ok, true)
        assert.strictEqual(body.persisted, false)
        assert.strictEqual(body.audit.scanId, audit.scanId)
    })
})
