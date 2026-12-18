import { describe, it } from 'node:test';
import assert from 'node:assert';
import { DISCOVER_CARD_LIMIT, loadDiscoverBoard } from './discover';
import { loadSiteRows, mergeSiteRows } from './site-merge';
import type { FlatSite } from './content';

/** A row as GET /api/sites returns it. */
function row(overrides: Record<string, unknown> = {}) {
    return {
        slug: 'linear.app',
        name: 'Linear - Plan and build products',
        url: 'https://linear.app/',
        tagline: 'Linear is a purpose-built tool for planning and building products.',
        category: null,
        stack: ['Next.js'],
        score: 91,
        performance: 88,
        accessibility: 94,
        seo: 92,
        bestPractices: 90,
        screenshot: null,
        scannedAt: '2026-12-03T10:00:00.000Z',
        verified: false,
        ...overrides,
    };
}

// The capture run found /discover saying "0 sites / Nothing listed yet" while two store rows had
// working /sites/<slug> pages: the board read the checked-in collection instead of the merged
// library. With nothing checked in and two rows in the store, the board must show the two rows.
describe('discover board', () => {
    it('shows the store rows when the checked-in collection is empty', async () => {
        const stored = [
            row({ slug: 'alpha.example', name: 'Alpha', url: 'https://alpha.example/', score: 70 }),
            row({ slug: 'beta.example', name: 'Beta', url: 'https://beta.example/', score: 95 }),
        ];
        // The same merge the app runs: curated is empty, the store answers two rows.
        const loadSites = async () => mergeSiteRows([], stored) as unknown as FlatSite[];
        const board = await loadDiscoverBoard(loadSites);
        assert.deepStrictEqual(
            board.map((site) => site.slug),
            ['beta.example', 'alpha.example'],
        );
        assert.strictEqual(board[0].name, 'Beta');
    });

    // Negative control: the same empty collection with the real store accessor answering null is an
    // empty board, so the assertion above is about the store rows and not about the loader answering
    // anything.
    it('shows nothing when the real store accessor returns null', async () => {
        const unavailable = (async () =>
            new Response(JSON.stringify({ ok: false, sites: [] }), {
                status: 503,
                headers: { 'content-type': 'application/json' },
            })) as unknown as typeof fetch;
        const rows = await loadSiteRows('https://unavailable.example', true, unavailable, () => {});
        assert.strictEqual(rows, null);
        const board = await loadDiscoverBoard(async () => mergeSiteRows([], rows ?? []) as unknown as FlatSite[]);
        assert.deepStrictEqual(board, []);
    });

    // The board rendered every row the store returned, up to ten pages of sixty. A visitor-facing
    // grid is capped and the page says so.
    it('caps the grid instead of rendering every stored page', async () => {
        const stored = Array.from({ length: DISCOVER_CARD_LIMIT + 80 }, (_, index) =>
            row({ slug: `s-${index}.example`, url: `https://s-${index}.example/`, score: index % 100 }),
        );
        const board = await loadDiscoverBoard(async () => mergeSiteRows([], stored) as unknown as FlatSite[]);
        assert.strictEqual(board.length, DISCOVER_CARD_LIMIT);
        assert.ok(DISCOVER_CARD_LIMIT < DISCOVER_CARD_LIMIT + 80);
    });
});
