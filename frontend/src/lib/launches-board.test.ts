/**
 * The launch boards read as ranked rows (Jay's pick, 5 Dec 2026): a rank number
 * as the left anchor, an 8px listing surface, and Boost as the only pill.
 *
 * These read the page sources rather than rendering them, like the other page
 * guards in this folder. What they catch, in order of likelihood: a board that
 * quietly goes back to tiles, a board that renders a rank without passing it, and
 * a row whose badge turns back into a pill beside the one control that should be.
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
            assert.match(src, /<ol class="launch-board"/)
            assert.match(src, /layout="row"/)
            assert.match(src, /rank=\{index \+ 1\}/, 'the rank is the position on the board')
            assert.doesNotMatch(src, /class="card-grid"/, 'a board is a list, not a grid of tiles')
        })
    }

    it('passes the board position through the same component the cards use', () => {
        const card = page('../components/LaunchCard.astro')
        assert.match(card, /rank\?: number/)
        assert.match(card, /layout\?: 'card' \| 'row'/)
        // A card that is not on a board keeps its default shape.
        assert.match(card, /layout = 'card'/)
        assert.match(card, /layout === 'row'/)
    })
})

describe('the row shape', () => {
    const css = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8')

    it('keeps the 8px radius the pick asks for', () => {
        assert.match(css, /\.launch-row\s*\{[^}]*border-radius:\s*8px/)
    })

    it('leaves the badge as a label, so the Boost control is the only pill', () => {
        assert.match(css, /\.launch-row \.badge\s*\{\s*border-radius:\s*var\(--radius-sm\)/)
        // And a bare `.badge` rule anywhere still keeps its pill. The anchor matters: without
        // `^` this pattern also matches `.launch-row .badge { ... }` above and fails on the rule
        // it is meant to allow - the mistake this guard made on its first real run.
        assert.doesNotMatch(css, /^\.badge\s*\{[^}]*border-radius:\s*var\(--radius-sm\)/m)
    })

    it('puts the rank at the left of the same row', () => {
        assert.match(css, /\.launch-row\s*\{[^}]*grid-template-columns:\s*2\.5rem minmax\(0, 1fr\)/)
        assert.match(css, /\.launch-rank\s*\{[^}]*font-variant-numeric:\s*tabular-nums/)
    })

    it('stacks the row on a phone instead of squeezing the name', () => {
        assert.match(css, /@media \(max-width: 640px\)\s*\{[\s\S]*?\.launch-row\s*\{[^}]*grid-template-columns:\s*2rem/)
    })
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
