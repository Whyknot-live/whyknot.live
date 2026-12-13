import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
    SCREENER_REPORTS_COLLECTION,
    buildReportDocument,
    isUsableAudit,
    loadScreenerReport,
    persistScreenerReport,
    type ScreenerReportsCollection,
} from '../utils/screener-reports';
import type { ScreenerAuditResult } from '../utils/screener';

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
        techStack: [{ name: 'Next.js', category: 'framework', confidence: 0.9 }],
        findings: [],
        ...overrides,
    };
}

/** The upsert applied to a plain array, the way Mongo would apply it. */
class MemoryReports implements ScreenerReportsCollection {
    rows: Record<string, unknown>[] = [];

    async updateOne(filter: { scanId: string }, update: { $set: Record<string, unknown> }): Promise<unknown> {
        const index = this.rows.findIndex((row) => row.scanId === filter.scanId);
        if (index === -1) {
            this.rows.push({ ...update.$set });
            return { matchedCount: 0, upsertedCount: 1 };
        }
        this.rows[index] = { ...this.rows[index], ...update.$set };
        return { matchedCount: 1, upsertedCount: 0 };
    }

    async findOne(filter: { scanId: string }): Promise<Record<string, unknown> | null> {
        return this.rows.find((row) => row.scanId === filter.scanId) ?? null;
    }
}

describe('screener_reports document', () => {
    it('stores the full audit under its scanId with the scan time', () => {
        const doc = buildReportDocument(audit(), new Date('2026-12-03T10:00:00.000Z'));
        assert.strictEqual(doc.scanId, 'scan_abcdefghjkmn');
        assert.strictEqual(doc.domain, 'linear.app');
        assert.strictEqual(doc.url, 'https://linear.app/');
        assert.strictEqual(doc.scannedAt.toISOString(), '2026-12-03T10:00:00.000Z');
        assert.deepStrictEqual(doc.audit, audit());
    });

    it('round-trips: a persisted report loads back whole, findings and all', async () => {
        const reports = new MemoryReports();
        const full = audit({
            findings: [
                { id: 'f1', category: 'seo', severity: 'low', title: 'Missing meta', description: 'No description.' },
            ],
        });
        assert.strictEqual(await persistScreenerReport(reports, full, new Date('2026-12-03T10:00:00.000Z')), true);
        const loaded = await loadScreenerReport(reports, 'scan_abcdefghjkmn');
        assert.deepStrictEqual(loaded, { kind: 'hit', audit: full });
    });

    // T-080: the report link must not expire. A report stored years ago still loads;
    // there is no age cutoff anywhere in the load path.
    // NC: add an age cutoff to loadScreenerReport and this test goes red.
    it('still resolves an old report: age never expires a link', async () => {
        const reports = new MemoryReports();
        assert.strictEqual(await persistScreenerReport(reports, audit(), new Date('2020-01-01T00:00:00.000Z')), true);
        const loaded = await loadScreenerReport(reports, 'scan_abcdefghjkmn');
        assert.strictEqual(loaded.kind, 'hit');
        if (loaded.kind === 'hit') assert.strictEqual(loaded.audit.domain, 'linear.app');
    });

    it('keeps one row per scanId: a re-persist updates instead of duplicating', async () => {
        const reports = new MemoryReports();
        assert.strictEqual(await persistScreenerReport(reports, audit(), new Date()), true);
        assert.strictEqual(
            await persistScreenerReport(
                reports,
                audit({
                    domain: 'example.com',
                    url: 'https://example.com/',
                    scores: { overall: 80, performance: 70, accessibility: 88, bestPractices: 85, seo: 90 },
                }),
                new Date(),
            ),
            true,
        );
        // m1: the overwritten VALUES win, not just the row count.
        assert.strictEqual(reports.rows.length, 1);
        assert.strictEqual(reports.rows[0].domain, 'example.com');
        const loaded = await loadScreenerReport(reports, 'scan_abcdefghjkmn');
        assert.strictEqual(loaded.kind, 'hit');
        if (loaded.kind === 'hit') {
            assert.strictEqual(loaded.audit.domain, 'example.com');
            assert.strictEqual(loaded.audit.scores.overall, 80);
            assert.strictEqual(loaded.audit.scores.performance, 70);
        }
    });

    it('answers miss for an unknown scanId, never a substitute report', async () => {
        const reports = new MemoryReports();
        assert.strictEqual(await persistScreenerReport(reports, audit(), new Date()), true);
        assert.deepStrictEqual(await loadScreenerReport(reports, 'scan_zzzzzzzzzzzz'), { kind: 'miss' });
    });

    it('refuses a stored document whose audit does not match the asked scanId', async () => {
        const reports = new MemoryReports();
        reports.rows.push({ scanId: 'scan_abcdefghjkmn', audit: audit({ scanId: 'scan_other' }) });
        assert.deepStrictEqual(await loadScreenerReport(reports, 'scan_abcdefghjkmn'), { kind: 'miss' });
    });

    it('refuses a corrupt stored audit instead of handing the page half a report', async () => {
        const reports = new MemoryReports();
        reports.rows.push({
            scanId: 'scan_abcdefghjkmn',
            audit: { scanId: 'scan_abcdefghjkmn', domain: 'linear.app' },
        });
        assert.deepStrictEqual(await loadScreenerReport(reports, 'scan_abcdefghjkmn'), { kind: 'miss' });
    });

    // m3: pillar scores are part of the usable shape. A corrupt row missing or
    // non-finite in any pillar reads as miss (no card, no invented numbers),
    // never as a half report the page and card could draw differently.
    it('refuses audits with missing or non-finite pillar scores', async () => {
        const missing = audit() as unknown as Record<string, unknown>;
        missing.scores = { overall: 91 };
        assert.strictEqual(isUsableAudit(missing, 'scan_abcdefghjkmn'), false);

        const nanPillar = audit({
            scores: { overall: 91, performance: Number.NaN, accessibility: 94, bestPractices: 90, seo: 92 },
        });
        assert.strictEqual(isUsableAudit(nanPillar, 'scan_abcdefghjkmn'), false);

        const infiniteOverall = audit({
            scores: {
                overall: Number.POSITIVE_INFINITY,
                performance: 88,
                accessibility: 94,
                bestPractices: 90,
                seo: 92,
            },
        });
        assert.strictEqual(isUsableAudit(infiniteOverall, 'scan_abcdefghjkmn'), false);

        const stringPillar = audit() as unknown as Record<string, unknown>;
        stringPillar.scores = { overall: 91, performance: '88', accessibility: 94, bestPractices: 90, seo: 92 };
        assert.strictEqual(isUsableAudit(stringPillar, 'scan_abcdefghjkmn'), false);

        assert.strictEqual(
            isUsableAudit(audit(), 'scan_abcdefghjkmn'),
            true,
            'valid audit (incl. old-format id) is usable',
        );
    });

    it('never throws: a store outage reads unavailable and writes as false', async () => {
        const failing: ScreenerReportsCollection = {
            updateOne: async () => {
                throw new Error('write concern failed');
            },
            findOne: async () => {
                throw new Error('read concern failed');
            },
        };
        assert.strictEqual(await persistScreenerReport(failing, audit(), new Date()), false);
        assert.deepStrictEqual(await loadScreenerReport(failing, 'scan_abcdefghjkmn'), { kind: 'unavailable' });
    });
});

describe('report route wiring', () => {
    const route = readFileSync(new URL('../routes/screener.ts', import.meta.url), 'utf8');
    const mongo = readFileSync(new URL('../utils/mongo.ts', import.meta.url), 'utf8');
    const store = readFileSync(new URL('../utils/screener-reports.ts', import.meta.url), 'utf8');

    // m1: guards are scoped to call sites inside the handlers, so the import
    // alone (no call paren) can never satisfy them.
    const storeRegion = () => {
        const start = route.indexOf('function storeCompletedScan');
        assert.ok(start > 0, 'storeCompletedScan located');
        return route.slice(start, route.indexOf('const scanSchema', start));
    };
    const postRegion = () => {
        const start = route.indexOf("router.post('/screener/scan'");
        assert.ok(start > 0, 'POST scan handler located');
        return route.slice(start, route.indexOf("router.get('/screener/report/:id'", start));
    };
    const getRegion = () => {
        const start = route.indexOf("router.get('/screener/report/:id'");
        assert.ok(start > 0, 'GET report handler located');
        return route.slice(start, route.indexOf("router.get('/screener/domain/:domain'", start));
    };

    it('persists every completed scan as a report', () => {
        assert.ok(storeRegion().includes('persistScreenerReport('), 'storeCompletedScan CALLS persistScreenerReport');
        const depsRegion = route.slice(
            route.indexOf('const defaultDeps'),
            route.indexOf('async function storeCompletedScan'),
        );
        assert.ok(depsRegion.includes('SCREENER_REPORTS_COLLECTION'), 'default wiring names the reports collection');
        assert.ok(postRegion().includes('storeCompletedScan('), 'scan handler CALLS storeCompletedScan');
        assert.ok(postRegion().includes('persisted'), 'scan response carries the persisted flag');
    });

    it('falls back to the persisted report when the in-memory cache misses', () => {
        assert.ok(getRegion().includes('loadScreenerReport('), 'report handler CALLS loadScreenerReport');
        assert.ok(
            getRegion().includes('report_unavailable'),
            'store outage answers unavailable, not the unknown-id 404',
        );
    });

    // NC: put "or expired" back in the 404 and this guard goes red.
    it('never tells a visitor their report expired', () => {
        assert.strictEqual(route.includes('not found or expired'), false, 'no expired 404 copy');
        assert.strictEqual(route.includes('Scan report not found or expired'), false, 'no expired 404 copy (2)');
    });

    it('creates the reports index with no TTL: nothing deletes a report by age', () => {
        assert.ok(mongo.includes("collection('screener_reports')"), 'mongo indexes screener_reports');
        const at = mongo.indexOf("collection('screener_reports')");
        const block = mongo.slice(at, at + 400);
        assert.strictEqual(block.includes('expireAfterSeconds'), false, 'no TTL index on screener_reports');
        assert.strictEqual(store.includes('expireAfterSeconds'), false, 'store module sets no expiry');
        assert.strictEqual(SCREENER_REPORTS_COLLECTION, 'screener_reports');
    });
});
