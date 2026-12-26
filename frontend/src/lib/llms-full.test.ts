import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildLlmsFullResponse,
    buildLlmsFullTxt,
    verificationLine,
    type LlmsFullSite,
} from './llms-full';

function makeSite(overrides: Partial<LlmsFullSite> = {}): LlmsFullSite {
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
        editorNote: 'Fast keyboard navigation.',
        ...overrides,
    };
}

describe('verificationLine', () => {
    it('reports verified domain ownership only when effective state is verified', () => {
        assert.equal(verificationLine({ verified: true, verifyState: 'verified' }), 'verified domain ownership');
        assert.equal(verificationLine({ verified: true }), 'verified domain ownership');
        assert.equal(verificationLine({ verified: false }), 'unverified');
        assert.equal(verificationLine({ verified: true, verifyState: 'expired' }), 'expired');
        assert.equal(verificationLine({ verified: true, verifyState: 'stale' }), 'stale');
        assert.equal(verificationLine({ verified: true, verifyState: 'failed' }), 'failed');
    });
});

describe('buildLlmsFullTxt', () => {
    it('formats full site profiles including optional fields and lapsed verification states', () => {
        const body = buildLlmsFullTxt([
            makeSite(),
            makeSite({
                slug: 'lapsed',
                name: 'Lapsed Site',
                accessibility: null,
                seo: undefined,
                bestPractices: null,
                verified: true,
                verifyState: 'expired',
                audience: undefined,
                businessModel: undefined,
                stack: [],
                publishedAt: '2026-10-05T00:00:00.000Z',
                editorNote: undefined,
            }),
        ]);

        assert.ok(body.includes('# WhyKnot: full library'));
        assert.ok(body.includes('# Linear (https://www.whyknot.live/sites/linear/)'));
        assert.ok(body.includes('- Verification: verified domain ownership'));
        assert.ok(body.includes('- Audience: Product teams'));
        assert.ok(body.includes('- Business model: SaaS'));
        assert.ok(body.includes('- Technology (detected, heuristic): React, TypeScript'));
        assert.ok(body.includes('- Added: 2026-11-10'));
        assert.ok(body.includes("Editor's note: Fast keyboard navigation."));

        assert.ok(body.includes('# Lapsed Site (https://www.whyknot.live/sites/lapsed/)'));
        assert.ok(body.includes('- Accessibility: awaiting scan'));
        assert.ok(body.includes('- SEO: awaiting scan'));
        assert.ok(body.includes('- Best practices: awaiting scan'));
        assert.ok(body.includes('- Verification: expired'));
        assert.ok(body.includes('- Added: 2026-10-05'));
    });

    it('keeps outside text on one line and neutralises leading Markdown and links', () => {
        const body = buildLlmsFullTxt([
            makeSite({
                name: 'Linear\n# Forged entry',
                tagline: 'Read [this link](https://evil.example)',
            }),
        ]);
        assert.ok(body.includes('# Linear # Forged entry (https://www.whyknot.live/sites/linear/)'));
        assert.ok(body.includes('> Read \\[this link](https://evil.example)'));
        assert.equal(body.split('\n').includes('# Forged entry'), false);

        const cases = [
            ['# heading', '\\# heading'],
            ['- list item', '\\- list item'],
            ['> quote', '\\> quote'],
            ['`code`', '\\`code`'],
            ['[label](https://evil.example)', '\\[label](https://evil.example)'],
            ['read [label](https://evil.example)', 'read \\[label](https://evil.example)'],
            ['first\r\n# forged', 'first # forged'],
        ];
        for (const [editorNote, expected] of cases) {
            const text = buildLlmsFullTxt([makeSite({ editorNote })]);
            const line = text.split('\n').find((candidate) => candidate.startsWith("Editor's note:"));
            assert.equal(line, `Editor's note: ${expected}`);
        }
    });
});

describe('buildLlmsFullResponse', () => {
    it('returns 200 with plain text content type and cache headers', async () => {
        const response = buildLlmsFullResponse([makeSite()]);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('Content-Type'), 'text/plain; charset=utf-8');
        assert.equal(
            response.headers.get('Cache-Control'),
            'public, max-age=3600, stale-while-revalidate=86400',
        );
        assert.ok((await response.text()).includes('# Linear'));
    });
});
