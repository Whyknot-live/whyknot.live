import { extractBlock, readSource } from './guard-helpers'
import { generateScanId } from '../utils/screener'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import {
    createScreenerRouter,
    MAX_REPORT_MISSES_PER_WINDOW,
    REPORT_MISS_WINDOW_MS,
    type ScreenerCollections,
} from '../routes/screener'
import { persistScreenerReport, type ScreenerReportsCollection } from '../utils/screener-reports'
import type { ScreenerAuditResult } from '../utils/screener'
import type { SiteScansCollection } from '../utils/sites'

/** A complete screener result, as `runScreenerAudit` builds one. */
function auditWithId(scanId: string, overrides: Partial<ScreenerAuditResult> = {}): ScreenerAuditResult {
    return {
        scanId,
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
            title: 'Linear',
            description: 'Plan and build products.',
            lang: 'en',
            charset: 'utf-8',
            canonical: 'https://linear.app/',
            ogTitle: 'Linear',
            ogDescription: 'Plan',
            ogImage: 'https://linear.app/og.png',
            twitterCard: 'summary_large_image',
            hasJsonLd: true,
        },
        security: { isHttps: true, headers: [{ name: 'X-Content-Type-Options', present: true, value: 'nosniff', status: 'pass', description: 'ok' }], score: 95 },
        techStack: [{ name: 'Next.js', category: 'framework', confidence: 0.9 }],
        findings: [],
        ...overrides,
    }
}

/** In-memory reports fake: applies the `$set` upsert the way Mongo would. */
class FakeReports implements ScreenerReportsCollection {
    rows: Record<string, unknown>[] = []
    findCalls = 0
    failUpdate = false
    failFind = false

    async updateOne(filter: { scanId: string }, update: { $set: Record<string, unknown> }): Promise<unknown> {
        if (this.failUpdate) throw new Error('reports write failed')
        const index = this.rows.findIndex((row) => row.scanId === filter.scanId)
        if (index === -1) {
            this.rows.push({ ...update.$set })
            return { matchedCount: 0, upsertedCount: 1 }
        }
        this.rows[index] = { ...this.rows[index], ...update.$set }
        return { matchedCount: 1, upsertedCount: 0 }
    }

    async findOne(filter: { scanId: string }): Promise<Record<string, unknown> | null> {
        this.findCalls += 1
        if (this.failFind) throw new Error('reports read failed')
        return this.rows.find((row) => row.scanId === filter.scanId) ?? null
    }
}

/** In-memory site_scans fake: one row per host. */
class FakeSiteScans implements SiteScansCollection {
    rows: Record<string, unknown>[] = []

    async updateOne(
        filter: { host: string },
        update: { $set: Record<string, unknown>; $setOnInsert: Record<string, unknown> },
    ): Promise<unknown> {
        const index = this.rows.findIndex((row) => row.host === filter.host)
        if (index === -1) {
            this.rows.push({ ...update.$setOnInsert, ...update.$set })
            return { matchedCount: 0, upsertedCount: 1 }
        }
        this.rows[index] = { ...this.rows[index], ...update.$set }
        return { matchedCount: 1, upsertedCount: 0 }
    }
}

interface Harness {
    router: ReturnType<typeof createScreenerRouter>
    reports: FakeReports
    siteScans: FakeSiteScans
    advance: (ms: number) => void
    scan: () => Promise<Response>
    report: (id: string) => Promise<Response>
}

/** A router over fakes: audit runner hands out queued scans, clock is manual. */
function harness(opts: { queue?: ScreenerAuditResult[]; cacheLimit?: number } = {}): Harness {
    const reports = new FakeReports()
    const siteScans = new FakeSiteScans()
    const queue = [...(opts.queue ?? [])]
    let now = 1_700_000_000_000
    let minted = 0
    const router = createScreenerRouter({
        runAudit: async () => queue.shift() ?? auditWithId(`scan_fake${minted++}`),
        collections: async (): Promise<ScreenerCollections> => ({ siteScans, reports }),
        now: () => now,
        cacheLimit: opts.cacheLimit,
    })
    return {
        router,
        reports,
        siteScans,
        advance: (ms) => {
            now += ms
        },
        scan: async () =>
            router.request('/screener/scan', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ url: 'https://linear.app/' }),
            }),
        report: async (id) => router.request(`/screener/report/${id}`),
    }
}

describe('screener route | persisted flag (M1)', () => {
    it('answers persisted:true when the report store accepts the scan', async () => {
        const h = harness({ queue: [auditWithId('scan_alpha')] })
        const res = await h.scan()
        assert.strictEqual(res.status, 200)
        const body = (await res.json()) as { ok: boolean; persisted: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(body.ok, true)
        assert.strictEqual(body.persisted, true)
        assert.strictEqual(body.audit.scanId, 'scan_alpha')
        assert.strictEqual(h.reports.rows.length, 1)

        const cached = await h.report('scan_alpha')
        assert.strictEqual(cached.status, 200)
        const cachedBody = (await cached.json()) as { persisted: boolean }
        assert.strictEqual(cachedBody.persisted, true, 'cache hit reports its persisted state')
    })

    it('answers persisted:false (still 200) when the report store fails', async () => {
        const h = harness({ queue: [auditWithId('scan_beta')] })
        h.reports.failUpdate = true
        const res = await h.scan()
        assert.strictEqual(res.status, 200, 'a store outage never fails the scan itself')
        const body = (await res.json()) as { ok: boolean; persisted: boolean }
        assert.strictEqual(body.ok, true)
        assert.strictEqual(body.persisted, false)
        assert.strictEqual(h.reports.rows.length, 0)
    })

    it('skips site_scans for sub-path scans while still persisting the report', async () => {
        const subpageAudit = auditWithId('scan_subpage', { url: 'https://linear.app/pricing?ref=1' })
        const h = harness({ queue: [subpageAudit] })
        const res = await h.router.request('/screener/scan', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url: 'https://linear.app/pricing?ref=1' }),
        })
        assert.strictEqual(res.status, 200)
        const body = (await res.json()) as { ok: boolean; persisted: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(body.ok, true)
        assert.strictEqual(body.persisted, true)
        assert.strictEqual(body.audit.scanId, 'scan_subpage')
        assert.strictEqual(h.siteScans.rows.length, 0, 'sub-path scan must not write to site_scans')
        assert.strictEqual(h.reports.rows.length, 1, 'sub-path scan still persists its per-scanId report')
    })
})

describe('screener route | cache-miss fallback (m1)', () => {
    it('POST scan -> evict from the in-memory cache -> GET still resolves from the store', async () => {
        const h = harness({
            cacheLimit: 2,
            queue: [auditWithId('scan_one'), auditWithId('scan_two'), auditWithId('scan_three')],
        })
        assert.strictEqual((await h.scan()).status, 200)
        assert.strictEqual((await h.scan()).status, 200)
        assert.strictEqual((await h.scan()).status, 200)
        const findsBefore = h.reports.findCalls
        const res = await h.report('scan_one')
        assert.strictEqual(res.status, 200)
        const body = (await res.json()) as { ok: boolean; persisted: boolean; audit: ScreenerAuditResult }
        assert.strictEqual(body.audit.scanId, 'scan_one')
        assert.strictEqual(body.persisted, true)
        assert.ok(h.reports.findCalls > findsBefore, 'evicted report resolved via the store, not the Map')
    })

    it('still resolves an old-format (12-char) scanId from the store', async () => {
        const h = harness()
        assert.strictEqual(await persistScreenerReport(h.reports, auditWithId('scan_abcdefghjkmn'), new Date()), true)
        const res = await h.report('scan_abcdefghjkmn')
        assert.strictEqual(res.status, 200)
        const body = (await res.json()) as { audit: ScreenerAuditResult }
        assert.strictEqual(body.audit.scanId, 'scan_abcdefghjkmn')
    })
})

describe('screener route | prune on fallback insert (m6)', () => {
    it('GET fallback inserts prune the cache to its limit, oldest first', async () => {
        const h = harness({ cacheLimit: 2 })
        for (const id of ['scan_a', 'scan_b', 'scan_c']) {
            assert.strictEqual(await persistScreenerReport(h.reports, auditWithId(id), new Date()), true)
        }
        assert.strictEqual((await h.report('scan_a')).status, 200)
        assert.strictEqual(h.reports.findCalls, 1)
        assert.strictEqual((await h.report('scan_b')).status, 200)
        assert.strictEqual(h.reports.findCalls, 2)
        assert.strictEqual((await h.report('scan_c')).status, 200)
        assert.strictEqual(h.reports.findCalls, 3)
        // scan_a was pruned when scan_c was inserted: reading it hits the store again.
        assert.strictEqual((await h.report('scan_a')).status, 200)
        assert.strictEqual(h.reports.findCalls, 4, 'scan_a re-seeded from the store after prune')
        // scan_c survived (newest side): still a cache hit, no store read.
        assert.strictEqual((await h.report('scan_c')).status, 200)
        assert.strictEqual(h.reports.findCalls, 4, 'scan_c still cached after scan_a re-seed')
    })

    it('drops a domain latest pointer only when its own scan is evicted', () => {
        const source = readFileSync(new URL('../routes/screener.ts', import.meta.url), 'utf8')
        const prune = /function pruneScanCache\(\) \{[\s\S]*?\n    \}/.exec(source)?.[0] ?? ''
        assert.match(prune, /domainLatestScan\.get\(evicted\.domain\) === firstKey/)
        assert.match(prune, /domainLatestScan\.delete\(evicted\.domain\)/)
    })
})

describe('screener route | read-time outage vs unknown id (M1)', () => {
    it('answers 503 report_unavailable when the store is down', async () => {
        const h = harness()
        h.reports.failFind = true
        const res = await h.report('scan_whatever')
        assert.strictEqual(res.status, 503)
        const body = (await res.json()) as { error: string }
        assert.strictEqual(body.error, 'report_unavailable')
    })

    it('answers 404 not_found for an unknown id on a healthy store', async () => {
        const h = harness()
        const res = await h.report('scan_nope')
        assert.strictEqual(res.status, 404)
        const body = (await res.json()) as { error: string; message: string }
        assert.strictEqual(body.error, 'not_found')
        assert.strictEqual(body.message, 'Scan report not found.')
    })
})

describe('screener route | GET miss rate limit (M2)', () => {
    it(`trips after ${MAX_REPORT_MISSES_PER_WINDOW} misses per window, hits stay unlimited, window resets`, async () => {
        const h = harness({ queue: [auditWithId('scan_hit')] })
        for (let i = 0; i < MAX_REPORT_MISSES_PER_WINDOW; i++) {
            const res = await h.report(`scan_unknown${i}`)
            assert.strictEqual(res.status, 404, `miss ${i + 1} is a plain 404`)
        }
        assert.strictEqual(h.reports.findCalls, MAX_REPORT_MISSES_PER_WINDOW)

        const limited = await h.report('scan_unknown_overflow')
        assert.strictEqual(limited.status, 429, 'next miss is rate limited')
        const limitedBody = (await limited.json()) as { error: string }
        assert.strictEqual(limitedBody.error, 'rate_limited')
        assert.strictEqual(h.reports.findCalls, MAX_REPORT_MISSES_PER_WINDOW, 'limited miss never reaches the store')

        // Unlimited hits: a fresh scan is cached and serves even with the miss budget spent.
        assert.strictEqual((await h.scan()).status, 200)
        const hit = await h.report('scan_hit')
        assert.strictEqual(hit.status, 200, 'cache hit is not miss-limited')

        // Window rolls over on the fake clock: misses answer 404 again.
        h.advance(REPORT_MISS_WINDOW_MS + 1)
        const afterWindow = await h.report('scan_unknown_after_window')
        assert.strictEqual(afterWindow.status, 404)
        assert.strictEqual(h.reports.findCalls, MAX_REPORT_MISSES_PER_WINDOW + 1)
    })
})

// Joined from screener.test.ts
;(() => {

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
})()
