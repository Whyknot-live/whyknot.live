import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    buildSiteScanDocument,
    hostFromUrl,
    persistSiteScan,
    siteScanUpsert,
    siteSlugFromHost,
    toPublicSite,
    type SiteScansCollection,
    type StoredSiteScan,
} from '../utils/sites';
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
        techStack: [
            { name: 'Next.js', category: 'framework', confidence: 0.9 },
            { name: 'Vercel', category: 'hosting', confidence: 0.8 },
            { name: 'Next.js', category: 'framework', confidence: 0.9 },
        ],
        findings: [],
        ...overrides,
    };
}

/** The upsert applied to a plain array, the way Mongo would apply it. */
class MemoryCollection implements SiteScansCollection {
    rows: Record<string, unknown>[] = [];

    async updateOne(
        filter: { host: string },
        update: { $set: Record<string, unknown>; $setOnInsert: Record<string, unknown> },
    ): Promise<unknown> {
        const index = this.rows.findIndex((row) => row.host === filter.host);
        if (index === -1) {
            this.rows.push({ ...update.$setOnInsert, ...update.$set });
            return { matchedCount: 0, upsertedCount: 1 };
        }
        this.rows[index] = { ...this.rows[index], ...update.$set };
        return { matchedCount: 1, upsertedCount: 0 };
    }
}

describe('site_scans document', () => {
    it('reads the host from the URL and uses it as the slug', () => {
        assert.strictEqual(hostFromUrl('https://Linear.App/pricing?x=1'), 'linear.app');
        assert.strictEqual(hostFromUrl('not a url'), null);
        assert.strictEqual(siteSlugFromHost('WWW.Linear.App.'), 'www.linear.app');
    });

    it('stores what the scan measured, deduplicated, and nothing it did not measure', () => {
        const doc = buildSiteScanDocument(audit(), new Date('2026-12-03T10:00:00.000Z'));
        assert.strictEqual(doc.host, 'linear.app');
        assert.strictEqual(doc.name, 'Linear - Plan and build products');
        assert.strictEqual(doc.stack.length, 2);
        assert.deepStrictEqual(doc.stack, ['Next.js', 'Vercel']);
        assert.strictEqual(doc.score, 91);
        assert.strictEqual(doc.accessibility, 94);
        assert.strictEqual(doc.verified, false);
        assert.strictEqual(doc.reviewed, false);
        assert.strictEqual(doc.category, null);
        assert.strictEqual(doc.screenshot, 'https://linear.app/og.png');
        assert.strictEqual(doc.scannedAt.toISOString(), '2026-12-03T10:00:00.000Z');
    });

    it('uses the host for a name when the page published no title', () => {
        const doc = buildSiteScanDocument(
            audit({ meta: { ...audit().meta, title: '   ', description: '' } }),
            new Date(),
        );
        assert.strictEqual(doc.name, 'linear.app');
        assert.strictEqual(doc.tagline, null);
    });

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
        );
        assert.strictEqual(/[<>]/.test(doc.name), false);
        assert.strictEqual(/[<>]/.test(doc.tagline ?? ''), false);
        assert.ok((doc.tagline ?? '').includes('alert(1)'), 'the readable text is kept, the tags are not');
        // Negative control: the raw meta text does contain angle brackets.
        assert.strictEqual(/[<>]/.test('</script><script>alert(1)</script>'), true);
    });

    it('drops a screenshot that is not an http url', () => {
        const doc = buildSiteScanDocument(
            audit({ meta: { ...audit().meta, ogImage: 'javascript:alert(1)' } }),
            new Date(),
        );
        assert.strictEqual(doc.screenshot, null);
    });
});

describe('site scan upsert', () => {
    it('upserts by host: a second scan updates the row instead of duplicating it', async () => {
        const collection = new MemoryCollection();
        const first = new Date('2026-12-01T10:00:00.000Z');
        const second = new Date('2026-12-03T10:00:00.000Z');

        assert.strictEqual(await persistSiteScan(collection, audit(), first), true);
        assert.strictEqual(collection.rows.length, 1);

        assert.strictEqual(
            await persistSiteScan(
                collection,
                audit({ scores: { overall: 80, performance: 70, accessibility: 88, bestPractices: 85, seo: 90 } }),
                second,
            ),
            true,
        );
        assert.strictEqual(collection.rows.length, 1, 'the same host is one row');
        const row = collection.rows[0];
        assert.strictEqual(row.score, 80, 'the newest measured score wins');
        assert.strictEqual(row.createdAt instanceof Date && row.createdAt.toISOString(), first.toISOString());
        assert.strictEqual(row.scannedAt instanceof Date && row.scannedAt.toISOString(), second.toISOString());
    });

    it('never overwrites an editorial category on a rescan', () => {
        const op = siteScanUpsert(buildSiteScanDocument(audit(), new Date()));
        assert.strictEqual('category' in op.update.$set, false);
        assert.strictEqual(op.update.$setOnInsert.category, null);
        assert.strictEqual(op.update.$setOnInsert.host, 'linear.app');
        assert.strictEqual(op.options.upsert, true);
    });

    // A scan cannot verify a site; an approved domain claim can. A rescan that writes `verified`
    // into $set would silently take an admin's badge away.
    it('leaves an admin verification alone on a rescan', async () => {
        const collection = new MemoryCollection();
        const first = new Date('2026-12-01T10:00:00.000Z');
        const second = new Date('2026-12-03T10:00:00.000Z');
        assert.strictEqual(await persistSiteScan(collection, audit(), first), true);
        collection.rows[0].verified = true;
        assert.strictEqual(await persistSiteScan(collection, audit(), second), true);
        assert.strictEqual(collection.rows[0].verified, true);

        const op = siteScanUpsert(buildSiteScanDocument(audit(), second));
        assert.strictEqual('verified' in op.update.$set, false);
        assert.strictEqual(op.update.$setOnInsert.verified, false);
    });

    // A scan is anonymous visitor input; an editor decides whether it is reviewed. A rescan must
    // neither set the flag nor erase a review an editor already gave.
    it('leaves the editorial review gate alone on a rescan', async () => {
        const collection = new MemoryCollection();
        const first = new Date('2026-12-01T10:00:00.000Z');
        const second = new Date('2026-12-03T10:00:00.000Z');
        assert.strictEqual(await persistSiteScan(collection, audit(), first), true);
        assert.strictEqual(collection.rows[0].reviewed, false, 'a new scan is unreviewed');
        collection.rows[0].reviewed = true;
        assert.strictEqual(await persistSiteScan(collection, audit(), second), true);
        assert.strictEqual(collection.rows[0].reviewed, true, 'a rescan cannot un-review a row');

        const op = siteScanUpsert(buildSiteScanDocument(audit(), second));
        assert.strictEqual('reviewed' in op.update.$set, false, 'a scan never sets reviewed');
        assert.strictEqual(op.update.$setOnInsert.reviewed, false);
    });

    it('answers false instead of throwing when the store refuses the write', async () => {
        const failing: SiteScansCollection = {
            updateOne: async () => {
                throw new Error('write concern failed');
            },
        };
        assert.strictEqual(await persistSiteScan(failing, audit(), new Date()), false);
    });
});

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
    };
}

describe('toPublicSite', () => {
    it('returns only the whitelisted projection', () => {
        const site = toPublicSite(storedRow());
        assert.ok(site);
        assert.deepStrictEqual(
            Object.keys(site).sort(),
            [
                'accessibility',
                'bestPractices',
                'category',
                'name',
                'performance',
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
            ].sort(),
        );
    });

    it('never serialises a private field', () => {
        const serialised = JSON.stringify(toPublicSite(storedRow()));
        for (const secret of [
            'ownerEmail',
            'owner@linear.app',
            'token',
            'claim_private_token',
            'auditLog',
            'set-cookie',
        ]) {
            assert.strictEqual(serialised.includes(secret), false, secret);
        }
        // Negative control: the same fixture spread through would leak, so this test can fail.
        const passthrough = JSON.stringify(storedRow());
        assert.strictEqual(passthrough.includes('ownerEmail'), true);
        assert.strictEqual(passthrough.includes('claim_private_token'), true);
    });

    it('refuses a row it cannot render as a page', () => {
        assert.strictEqual(toPublicSite(null), null);
        assert.strictEqual(toPublicSite(storedRow({ slug: '' })), null);
        assert.strictEqual(toPublicSite(storedRow({ name: '   ' })), null);
        assert.strictEqual(toPublicSite(storedRow({ url: undefined })), null);
    });

    it('reads a missing score as null, never as zero', () => {
        const site = toPublicSite(storedRow({ score: undefined, accessibility: undefined }));
        assert.ok(site);
        assert.strictEqual(site.score, null);
        assert.strictEqual(site.accessibility, null);
    });

    it('carries the review gate so a listing can say whether a human checked it', () => {
        assert.strictEqual(toPublicSite(storedRow())?.reviewed, false);
        assert.strictEqual(toPublicSite(storedRow({ reviewed: true }))?.reviewed, true);
        // Only a literal true is reviewed: a stray string must not open the gate.
        assert.strictEqual(toPublicSite(storedRow({ reviewed: 'true' }))?.reviewed, false);
    });
});
