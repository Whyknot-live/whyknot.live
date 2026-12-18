import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    extractBlock,
    extractCallExpression,
    extractCollectionStatements,
    readSource,
    stripJsComments,
} from './guard-helpers';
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
    const route = readSource(import.meta.url, '../routes/screener.ts');
    const mongo = readSource(import.meta.url, '../utils/mongo.ts');
    const store = readSource(import.meta.url, '../utils/screener-reports.ts');

    // m1: guards are scoped to call sites inside the handlers, so the import
    // alone (no call paren) can never satisfy them.
    const wiresReportPersistence = (routeSource: string): boolean => {
        const storeRegion = extractBlock(routeSource, 'async function storeCompletedScan');
        const depsRegion = extractBlock(routeSource, 'const defaultDeps');
        const postRegion = extractCallExpression(routeSource, /router\.post\s*\(\s*['"]\/screener\/scan['"]/);
        if (!storeRegion || !depsRegion || !postRegion) return false;
        return (
            storeRegion.includes('persistScreenerReport(') &&
            depsRegion.includes('SCREENER_REPORTS_COLLECTION') &&
            postRegion.includes('storeCompletedScan(') &&
            postRegion.includes('persisted')
        );
    };

    const wiresReportFallback = (routeSource: string): boolean => {
        const getRegion = extractCallExpression(routeSource, /router\.get\s*\(\s*['"]\/screener\/report\/:id['"]/);
        if (!getRegion) return false;
        return getRegion.includes('loadScreenerReport(') && getRegion.includes('report_unavailable');
    };

    const hasNoExpiredCopy = (routeSource: string): boolean => {
        const clean = stripJsComments(routeSource);
        return !clean.includes('not found or expired') && !clean.includes('Scan report not found or expired');
    };

    const hasNonExpiringReportsIndex = (mongoSource: string, storeSource: string): boolean => {
        const stmts = extractCollectionStatements(mongoSource, 'screener_reports');
        if (stmts.length === 0) return false;
        if (stmts.some((stmt) => stmt.includes('expireAfterSeconds'))) return false;
        return !stripJsComments(storeSource).includes('expireAfterSeconds');
    };

    it('persists every completed scan as a report', () => {
        assert.strictEqual(
            wiresReportPersistence(route),
            true,
            'screener route must wire persistScreenerReport and storeCompletedScan',
        );
    });

    it('negative control: dropping persistScreenerReport breaks the persistence guard', () => {
        assert.strictEqual(wiresReportPersistence(route.replace(/persistScreenerReport\(/g, 'noop(')), false);
    });

    it('falls back to the persisted report when the in-memory cache misses', () => {
        assert.strictEqual(
            wiresReportFallback(route),
            true,
            'GET report handler must call loadScreenerReport and answer report_unavailable on outage',
        );
    });

    it('negative control: dropping loadScreenerReport breaks the fallback guard', () => {
        assert.strictEqual(wiresReportFallback(route.replace(/loadScreenerReport\(/g, 'noop(')), false);
    });

    it('never tells a visitor their report expired', () => {
        assert.strictEqual(hasNoExpiredCopy(route), true, 'no expired 404 copy in screener route');
    });

    it('negative control: reintroducing "not found or expired" copy fails the guard', () => {
        assert.strictEqual(
            hasNoExpiredCopy("return c.json({ error: 'Scan report not found or expired' }, 404)"),
            false,
        );
        assert.strictEqual(
            hasNoExpiredCopy("// old: Scan report not found or expired\nreturn c.json({ error: 'not found' }, 404)"),
            true,
        );
    });

    it('creates the reports index with no TTL: nothing deletes a report by age', () => {
        assert.strictEqual(
            hasNonExpiringReportsIndex(mongo, store),
            true,
            'screener_reports index must exist with no expireAfterSeconds',
        );
        assert.strictEqual(SCREENER_REPORTS_COLLECTION, 'screener_reports');
    });

    it('negative control: adding expireAfterSeconds to screener_reports fails, while TTL on another collection does not false-trigger', () => {
        const withTtl = `
            await db.collection('screener_reports').createIndex(
                { createdAt: 1 },
                { expireAfterSeconds: 86400, background: true }
            )
        `;
        assert.strictEqual(hasNonExpiringReportsIndex(withTtl, store), false, 'TTL on screener_reports must fail');

        const ttlOnOther = `
            await db.collection('screener_reports').createIndex({ scanId: 1 }, { unique: true })
            await db.collection('waitlist').createIndex({ createdAt: 1 }, { expireAfterSeconds: 86400 })
        `;
        assert.strictEqual(
            hasNonExpiringReportsIndex(ttlOnOther, store),
            true,
            'TTL on an unrelated collection must not contaminate screener_reports',
        );
    });
});
