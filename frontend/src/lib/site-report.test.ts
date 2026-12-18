import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildSiteReportMarkdown,
    buildSiteReportResponse,
    reportVerificationLine,
    type SiteReportInput,
} from './site-report';

function makeSite(overrides: Partial<SiteReportInput> = {}): SiteReportInput {
    return {
        slug: 'linear',
        name: 'Linear',
        tagline: 'Purpose-built tool for planning and building products.',
        url: 'https://linear.app',
        type: 'product',
        category: 'Project Tools',
        score: 94,
        performance: 97,
        accessibility: 95,
        seo: 100,
        bestPractices: 96,
        verified: true,
        verifyState: 'verified',
        audience: 'Product teams',
        businessModel: 'SaaS',
        stack: ['React', 'TypeScript'],
        publishedAt: new Date('2026-11-10T00:00:00.000Z'),
        ...overrides,
    };
}

describe('reportVerificationLine', () => {
    it('reports verified (domain ownership) when currently verified', () => {
        assert.equal(
            reportVerificationLine({ verified: true, verifyState: 'verified' }),
            'verified (domain ownership)',
        );
        assert.equal(reportVerificationLine({ verified: true }), 'verified (domain ownership)');
    });

    it('reports unverified when not verified', () => {
        assert.equal(reportVerificationLine({ verified: false, verifyState: 'unverified' }), 'unverified');
        assert.equal(reportVerificationLine({ verified: false }), 'unverified');
    });

    it('reports lapsed verification states instead of verified (domain ownership)', () => {
        assert.equal(reportVerificationLine({ verified: true, verifyState: 'expired' }), 'expired');
        assert.equal(reportVerificationLine({ verified: true, verifyState: 'stale' }), 'stale');
        assert.equal(reportVerificationLine({ verified: true, verifyState: 'failed' }), 'failed');
    });
});

describe('buildSiteReportMarkdown', () => {
    it('renders full report markdown with optional fields and formatted date', () => {
        const md = buildSiteReportMarkdown(makeSite());
        assert.ok(md.includes('# Linear'));
        assert.ok(md.includes('> Purpose-built tool for planning and building products.'));
        assert.ok(md.includes('- **WhyKnot score:** 94/100'));
        assert.ok(md.includes('- **Verification:** verified (domain ownership)'));
        assert.ok(md.includes('- **Audience:** Product teams'));
        assert.ok(md.includes('- **Business model:** SaaS'));
        assert.ok(md.includes('- **Technology (detected, heuristic):** React, TypeScript'));
        assert.ok(md.includes('- **Added:** 2026-11-10'));
        assert.ok(md.includes('- **Profile:** https://www.whyknot.live/sites/linear'));
    });

    it('reports lapsed verifyState in rendered markdown instead of verified (domain ownership)', () => {
        for (const state of ['expired', 'stale', 'failed'] as const) {
            const md = buildSiteReportMarkdown(makeSite({ verified: true, verifyState: state }));
            assert.ok(md.includes(`- **Verification:** ${state}`), `expected ${state} in report markdown`);
            assert.ok(!md.includes('verified (domain ownership)'), `must not report verified for ${state}`);
        }
    });

    it('omits optional fields when absent and falls back to awaiting scan', () => {
        const md = buildSiteReportMarkdown(
            makeSite({
                accessibility: null,
                seo: undefined,
                bestPractices: null,
                verified: false,
                verifyState: undefined,
                audience: undefined,
                businessModel: undefined,
                stack: [],
                publishedAt: '2026-10-01',
            }),
        );
        assert.ok(md.includes('- **Accessibility:** awaiting scan'));
        assert.ok(md.includes('- **SEO:** awaiting scan'));
        assert.ok(md.includes('- **Best practices:** awaiting scan'));
        assert.ok(md.includes('- **Verification:** unverified'));
        assert.ok(md.includes('- **Added:** 2026-10-01'));
        assert.ok(!md.includes('**Audience:**'));
        assert.ok(!md.includes('**Business model:**'));
        assert.ok(!md.includes('**Technology (detected, heuristic):**'));
    });
});

describe('buildSiteReportResponse', () => {
    it('returns 404 Not found when site is missing', async () => {
        const response = buildSiteReportResponse(undefined);
        assert.equal(response.status, 404);
        assert.equal(await response.text(), 'Not found');
    });

    it('returns 200 with markdown content type and cache headers', async () => {
        const response = buildSiteReportResponse(makeSite());
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('Content-Type'), 'text/markdown; charset=utf-8');
        assert.equal(response.headers.get('Cache-Control'), 'public, max-age=3600, stale-while-revalidate=86400');
        assert.ok((await response.text()).startsWith('# Linear\n'));
    });
});
