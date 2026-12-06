/**
 * The six launch boards own their rows and their counts in one module (Jay's
 * pick, 6 Dec 2026: keep the six tab links and add a count to each).
 *
 * A count is only honest if it is the length of the rows that board renders, so
 * these tests check exactly that for all six keys on live-only and scheduled
 * fixtures, then pin the three clock anchors that differ per board. The last
 * guard reads the page sources: a page that grows back a private filter or a
 * hand-counted number would make the tab bar lie without failing any other gate.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { boardCounts, boardRows, type BoardLaunch } from './launch-boards'
import { isIn30dWindow } from './launch-events'
import { backingVelocity, decayedVelocity } from './ranking'

/** The six keys, in the tab-bar order. */
const KEYS = ['today', 'week', 'month', 'rising', 'upcoming', 'winners'] as const

function launch(slug: string, publishedAt: string, extra: Partial<BoardLaunch> = {}): BoardLaunch {
    return { slug, publishedAt: new Date(publishedAt), votes: 0, comments: 0, status: 'live', ...extra }
}

/** Live entries only, far enough in the past to be outside every wall-clock window. */
const LIVE: BoardLaunch[] = [
    launch('a-newest', '2020-01-01T12:00:00Z', { votes: 10 }),
    launch('a-older', '2019-12-20T12:00:00Z', { votes: 100 }),
]

/** Scheduled entries on two different future weeks, plus two live rows in one week. */
const SCHEDULED: BoardLaunch[] = [
    launch('b-live-old', '2026-12-01T12:00:00Z', { votes: 3 }),
    launch('b-live-new', '2026-12-06T12:00:00Z', { votes: 4 }),
    launch('b-scheduled-1', '2099-01-01T12:00:00Z', { status: 'scheduled', votes: 5 }),
    launch('b-scheduled-2', '2099-01-10T12:00:00Z', { status: 'scheduled', votes: 5 }),
]

/** A slug from any row shape: a launch on most boards, a ranked row on Today, a week on Winners. */
type Row = { slug?: string; launch?: { slug: string }; winner?: { slug: string } }
const slugs = (rows: Row[]) =>
    rows.map((row) => (row.launch ?? row.winner ?? row).slug)

const withoutComments = (source: string) =>
    source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '')

describe('the board counts are the rows', () => {
    for (const [name, fixture] of [
        ['live-only', LIVE],
        ['with scheduled entries', SCHEDULED],
    ] as const) {
        it(`counts exactly the rendered rows on all six keys (${name})`, () => {
            const counts = boardCounts(fixture)
            for (const key of KEYS) {
                assert.strictEqual(
                    boardRows(key, fixture).length,
                    counts[key],
                    `${key}: the count must be the length of the rows, never a separate number`,
                )
            }
        })
    }

    it('returns the exact rows each board is expected to hold', () => {
        // Live-only fixture: 2020-01-01 is the newest live launch.
        assert.deepStrictEqual(boardCounts(LIVE), {
            today: 1,
            week: 1,
            month: 2,
            rising: 2,
            upcoming: 0,
            winners: 2,
        })
        assert.strictEqual(boardRows('today', LIVE)[0].launch.slug, 'a-newest')
    })
})

describe('scheduled launches stay on the boards that show them', () => {
    const liveOnlyFixture = SCHEDULED.filter((entry) => entry.status !== 'scheduled')

    it('leaves Today, This week and Month unchanged', () => {
        const full = boardCounts(SCHEDULED)
        const live = boardCounts(liveOnlyFixture)
        assert.strictEqual(full.today, live.today)
        assert.strictEqual(full.week, live.week)
        assert.strictEqual(full.month, live.month)

        for (const rows of [
            boardRows('today', SCHEDULED),
            boardRows('week', SCHEDULED),
            boardRows('month', SCHEDULED),
        ] as Row[][]) {
            assert.ok(!slugs(rows).includes('b-scheduled-1'), 'a scheduled entry never reaches the day boards')
        }
    })

    it('appears on Rising, Upcoming and Winners, counts included', () => {
        const full = boardCounts(SCHEDULED)
        const live = boardCounts(liveOnlyFixture)
        assert.ok(full.rising > live.rising, 'Rising includes scheduled entries')
        assert.ok(full.upcoming > live.upcoming, 'Upcoming includes scheduled entries')
        assert.ok(full.winners > live.winners, 'a scheduled launch can win its own week')

        assert.ok(slugs(boardRows('rising', SCHEDULED)).includes('b-scheduled-1'))
        assert.ok(slugs(boardRows('upcoming', SCHEDULED)).includes('b-scheduled-1'))
        assert.ok(slugs(boardRows('winners', SCHEDULED)).includes('b-scheduled-1'))
    })
})

describe('each board keeps its own clock', () => {
    it('anchors Month and Rising on the newest launch, not the wall clock', () => {
        // The whole fixture is years before today: a wall-clock anchor would empty
        // both boards, so either count going non-zero proves the launch-day anchor.
        assert.strictEqual(LIVE.filter((entry) => isIn30dWindow(entry.publishedAt, Date.now())).length, 0)
        assert.strictEqual(boardRows('month', LIVE).length, 2)

        const anchored = slugs(boardRows('rising', LIVE))
        assert.deepStrictEqual(anchored, ['a-newest', 'a-older'])

        // The same sort on the wall clock flips the order, so the assertion above
        // is evidence of the anchor and not of a coincidence in the fixtures.
        const now = Date.now()
        const velocity = (entry: BoardLaunch) =>
            decayedVelocity(backingVelocity(entry, now), entry.publishedAt, now)
        const wallClock = [...LIVE].sort((a, b) => velocity(b) - velocity(a)).map((entry) => entry.slug)
        assert.notDeepStrictEqual(anchored, wallClock)
    })

    it('anchors Upcoming on the real clock, not the newest entry', () => {
        // b-scheduled-1 is earlier than the newest entry, so a newest-anchored
        // Upcoming would call it past; the real clock counts it as still ahead.
        const upcoming = slugs(boardRows('upcoming', SCHEDULED))
        assert.ok(upcoming.includes('b-scheduled-1'))
        assert.ok(!upcoming.includes('b-live-new'))
    })
})

describe('no board page keeps a private copy of its filter or its count', () => {
    const PAGES = ['index', 'week', 'month', 'rising', 'upcoming', 'winners/index']
    const PRIVATE_FILTERS = [/isIn30dWindow\(/, /isUpcoming\(/, /weeklyWinners\(/, /launchDayBounds\(/]
    const read = (file: string) =>
        withoutComments(readFileSync(new URL(`../pages/launches/${file}.astro`, import.meta.url), 'utf8'))

    for (const file of PAGES) {
        it(`${file} goes through launch-boards and holds one raw launch list`, () => {
            const src = read(file)
            assert.match(src, /boardRows\(/, `${file} reads its rows from the module`)
            assert.match(src, /counts=\{counts\}/, `${file} hands the tab bar the module's counts`)
            assert.strictEqual(
                (src.match(/getFlatLaunches\(/g) ?? []).length,
                1,
                `${file} reads the raw launch list exactly once`,
            )
            for (const filter of PRIVATE_FILTERS) {
                assert.doesNotMatch(
                    src,
                    filter,
                    `${file} must not own ${filter.source} any more: the module owns every board filter`,
                )
            }
        })
    }
})
