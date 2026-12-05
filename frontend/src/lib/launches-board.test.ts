/**
 * The launch boards read as ranked rows (Jay's pick, 5 Dec 2026). Every board
 * (today, week, month, rising) renders one LaunchRow per launch with its rank,
 * never a tile grid. l37 turned the today board into the ranked list; these read
 * the page sources so the other three cannot lag behind and quietly go back to
 * tiles, and so a board cannot render a rank without passing it.
 *
 * The row's own shape (8px radius, mono rank, no card class) is guarded in
 * scripts/launch-row-guards.test.ts, against the one component all boards use.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'

const page = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

const boards = ['index', 'week', 'month', 'rising'] as const

describe('every launch board', () => {
    for (const board of boards) {
        it(`${board} renders ranked rows, not a tile grid`, () => {
            const src = page(`../pages/launches/${board}.astro`)
            assert.match(src, /import LaunchRow from/)
            assert.match(src, /<ol class="launch-rows"/)
            assert.match(src, /<LaunchRow launch=/)
            assert.match(src, /rank=\{/, 'the rank is the position on the board')
            assert.doesNotMatch(src, /class="card-grid"/, 'a board is a list, not a grid of tiles')
        })
    }
})

describe('the weekly header', () => {
    it('carries the ISO week and the days it covers, in the H1 area', () => {
        const src = page('../pages/launches/week.astro')
        assert.match(src, /const week = weekKey\(today\)/)
        assert.match(src, /const range = formatDayRange\(weekAgo, today\)/)
        assert.match(src, /eyebrow=\{`Launch board[^`]*\$\{week\}[^`]*\$\{range\}/)
    })

    it('no longer repeats the range in a sentence underneath', () => {
        const src = page('../pages/launches/week.astro')
        // The description still feeds the page's own meta tags; it is just not rendered.
        assert.doesNotMatch(src, /<SectionHeader[^>]*description=\{description\}/)
        // Read the markup, not the comments. The old sentence is quoted in the file's own
        // explanatory comment, so an assertion over the raw source fails on the note that
        // says it was removed - which is what happened on this guard's first real run.
        const markup = src
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .replace(/^\s*\/\/.*$/gm, '')
        assert.doesNotMatch(markup, /Every launch in the week of/i)
    })
})
