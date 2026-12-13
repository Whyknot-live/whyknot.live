/**
 * The launch boards read as ranked rows (Jay's pick, 5 Dec 2026). Every board
 * (today, week, month, rising) renders one LaunchRow per launch, never a tile grid. l37 turned
 * the today board into the ranked list; these read the page sources so the other three cannot
 * lag behind and quietly go back to tiles.
 *
 * Only the boards that compute a real order print a rank numeral. Today ranks by backing
 * velocity and Rising by decayed velocity, so their number is a rank. Week and Month sort
 * newest-first, which is date order, so they pass no rank at all - the row's accessible name
 * would otherwise tell a screen-reader user that the newest launch is "Rank 1" of a ranking
 * nobody computed (review F1, 5 Dec 2026). SCR-25 (re-score round 2) exception: the week
 * board numbers its newest-first positions, labelled Position in the row — a true
 * statement about a date-ordered list, with the board family's numeral restored.
 *
 * Every assertion runs over source with its comments stripped: the first version matched raw
 * text, so a comment could satisfy it and `rank={0}` passed `rank={` (review F3).
 *
 * The row's own shape (8px radius, mono rank, no card class) is guarded in
 * scripts/launch-row-guards.test.ts, against the one component all boards use.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'

const page = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

/** The page as written minus its comments, so prose can never satisfy a markup check. */
const withoutComments = (source: string) =>
    source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '')

const markup = (rel: string) => withoutComments(page(rel))

/** Every class token in the markup, from class= or className=, in either quote style. */
function classTokens(source: string): string[] {
    const tokens: string[] = []
    for (const found of source.matchAll(/\bclass(?:Name)?\s*=\s*(?:\{?\s*)?(["'`])([^"'`]*)\1/g)) {
        tokens.push(...found[2].split(/\s+/).filter(Boolean))
    }
    return tokens
}

const boards = ['index', 'week', 'month', 'rising'] as const

/**
 * The exact rank expression each board is allowed to pass. A board missing from this map is
 * date-ordered: it must pass no rank at all, and the exact call is asserted instead.
 */
const rankedBoards: Partial<Record<(typeof boards)[number], { call: RegExp; rank: RegExp }>> = {
    index: { call: /<LaunchRow launch=\{row\.launch\} /, rank: /rank=\{row\.rank\} \/>/ },
    rising: { call: /<LaunchRow launch=\{launch\} /, rank: /rank=\{index \+ 1\} \/>/ },
    // SCR-25 (AUDIT-1213 re-score round 2, deliberate): the week board numbers
    // its newest-first POSITIONS like the rest of the board family. Position
    // is labelled as position in LaunchRow — never as a computed rank — so
    // the F1 truthfulness concern (a date-order numeral read as "Rank 1")
    // does not apply; the row's accessible name says Position.
    week: { call: /<LaunchRow launch=\{launch\} /, rank: /position=\{index \+ 1\} \/>/ },
}

const datedBoards = ['week', 'month'] as const

describe('every launch board', () => {
    for (const board of boards) {
        it(`${board} renders launch rows, not a tile grid`, () => {
            const src = markup(`../pages/launches/${board}.astro`)
            assert.match(src, /import LaunchRow from/, 'the board imports the row component')
            assert.match(src, /<ol class="launch-rows"/, 'the board is one ordered list')
            assert.doesNotMatch(src, /<LaunchCard/, 'a board renders rows, never the large tile card')
            assert.ok(
                !classTokens(src).includes('card-grid'),
                'a board is a list, not a grid of tiles'
            )
        })

        it(`${board} passes the rank its own order computes, and no other`, () => {
            const src = markup(`../pages/launches/${board}.astro`)
            const ranked = rankedBoards[board]
            if (ranked) {
                assert.match(src, ranked.call, `${board} passes the launch it holds`)
                assert.match(src, ranked.rank, `${board} passes the board's own rank`)
                return
            }
            assert.match(src, /<LaunchRow launch=\{launch\} \/>/, `${board} passes the launch and no rank`)
            assert.doesNotMatch(src, /rank=\{/, `${board} sorts by date, so it prints no rank numeral`)
        })
    }

    for (const board of datedBoards) {
        it(`${board} is date order, newest first`, () => {
            const src = markup(`../pages/launches/${board}.astro`)
            assert.match(src, /b\.publishedAt\.valueOf\(\) - a\.publishedAt\.valueOf\(\)/)
        })
    }
})

describe('the weekly header', () => {
    it('carries the ISO week and the days it covers, in the H1 area', () => {
        const src = markup('../pages/launches/week.astro')
        assert.match(src, /const week = weekKey\(today\)/)
        assert.match(src, /const range = formatDayRange\(weekAgo, today\)/)
        assert.match(src, /board\.length > 0 \? `Launch board[^`]*\$\{week\}[^`]*\$\{range\}`/)
        assert.match(src, /eyebrow=\{eyebrow\}/)
    })

    it('suppresses the epoch-derived eyebrow dates on an empty board', () => {
        const src = markup('../pages/launches/week.astro')
        // An empty library leaves weekBounds anchored on the epoch (1970), so the
        // week key and the range must not render; the plain eyebrow stands instead.
        assert.match(
            src,
            /board\.length > 0 \? `Launch board[^`]*\$\{week\}[^`]*\$\{range\}` : 'Launch board'/,
            'empty board prints no week key or range'
        )
        assert.match(src, /eyebrow=\{eyebrow\}/, 'the header renders the guarded eyebrow')
    })

    it('no longer repeats the range in a sentence underneath', () => {
        const src = markup('../pages/launches/week.astro')
        // The description still feeds the page's own meta tags; it is just not rendered.
        assert.doesNotMatch(src, /<SectionHeader[^>]*description=\{description\}/)
        // The markup, not the comments: the old sentence is quoted in the file's own
        // explanatory note, so an assertion over raw source fails on the note that says it was
        // removed - which is what happened on this guard's first real run.
        assert.doesNotMatch(src, /Every launch in the week of/i)
    })
})
