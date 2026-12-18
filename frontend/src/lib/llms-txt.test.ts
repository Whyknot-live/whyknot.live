import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildLlmsTxt, buildLlmsTxtResponse } from './llms-txt';

describe('buildLlmsTxt', () => {
    it('lists sites, collections, and topics, and gates report.md links to checked-in reportSlugs', () => {
        const body = buildLlmsTxt({
            sites: [
                { slug: 'linear', name: 'Linear', tagline: 'Issue tracking.', score: 94 },
                { slug: 'scanned.example', name: 'Scanned Site', tagline: 'Auto-scanned row.', score: 78 },
            ],
            collections: [{ slug: 'craft', name: 'Craft', description: 'Hand-built web tools.' }],
            topics: [{ slug: 'devtools', name: 'Devtools', description: 'Developer utilities.' }],
            reportSlugs: new Set(['linear']),
        });

        assert.ok(body.includes('- [Linear](https://www.whyknot.live/sites/linear): Issue tracking. (score 94)'));
        assert.ok(
            body.includes(
                '- [Scanned Site](https://www.whyknot.live/sites/scanned.example): Auto-scanned row. (score 78)',
            ),
        );
        assert.ok(body.includes('- [Craft](https://www.whyknot.live/collections/craft): Hand-built web tools.'));
        assert.ok(body.includes('- [Devtools](https://www.whyknot.live/topics/devtools): Developer utilities.'));
        assert.ok(body.includes('- [Linear report](https://www.whyknot.live/sites/linear/report.md)'));
        assert.ok(
            !body.includes('/sites/scanned.example/report.md'),
            'scanned rows without checked-in entries must not receive report.md links',
        );
        assert.ok(body.includes('Full profiles with provenance: https://www.whyknot.live/llms-full.txt'));
    });
});

describe('buildLlmsTxtResponse', () => {
    it('returns 200 with plain text content type and cache headers', async () => {
        const response = buildLlmsTxtResponse({
            sites: [],
            collections: [],
            topics: [],
            reportSlugs: new Set(),
        });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('Content-Type'), 'text/plain; charset=utf-8');
        assert.equal(response.headers.get('Cache-Control'), 'public, max-age=3600, stale-while-revalidate=86400');
        assert.ok((await response.text()).startsWith('# WhyKnot\n'));
    });
});
