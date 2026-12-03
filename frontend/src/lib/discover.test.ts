import { describe, it } from 'node:test'
import assert from 'node:assert'
import { loadDiscoverBoard } from './discover'
import { mergeSiteRows } from './site-merge'
import type { FlatSite } from './content'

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
    }
}

// The capture run found /discover saying "0 sites / Nothing listed yet" while two store rows had
// working /sites/<slug> pages: the board read the checked-in collection instead of the merged
// library. With nothing checked in and two rows in the store, the board must show the two rows.
describe('discover board', () => {
    it('shows the store rows when the checked-in collection is empty', async () => {
        const stored = [
            row({ slug: 'alpha.example', name: 'Alpha', url: 'https://alpha.example/', score: 70 }),
            row({ slug: 'beta.example', name: 'Beta', url: 'https://beta.example/', score: 95 }),
        ]
        // The same merge the app runs: curated is empty, the store answers two rows.
        const loadSites = async () => mergeSiteRows([], stored) as unknown as FlatSite[]
        const board = await loadDiscoverBoard(loadSites)
        assert.deepStrictEqual(board.map((site) => site.slug), ['beta.example', 'alpha.example'])
        assert.strictEqual(board[0].name, 'Beta')
    })

    // Negative control: the same empty collection with no store rows is an empty board, so the
    // assertion above is about the store rows and not about the loader answering anything.
    it('shows nothing when neither the collection nor the store has a site', async () => {
        const board = await loadDiscoverBoard(async () => [])
        assert.deepStrictEqual(board, [])
    })
})
