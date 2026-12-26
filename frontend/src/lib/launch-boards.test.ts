import { countdownParts as _cpLE, formatDayRange as _fdrLE, isIn30dWindow as _iwLE, isScheduled as _isLE, isUpcoming as _iuLE, launchDayBounds as _ldbLE, liveOnly as _loLE, rankedRecent as _rrLE, unansweredCount as _ucLE, weekKey as _wkLE, weeklyWinners as _wwLE } from './launch-events'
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
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
    archiveWeekPaths,
    boardClock,
    boardCounts,
    boardRows,
    calendarWeekStart,
    monthFallback,
    nextWeekKey,
    nextWeekStart,
    railWinner,
    todayFallback,
    todayLaunches,
    weekBounds,
    weekFallback,
    type BoardLaunch,
} from './launch-boards'
import { isIn30dWindow, isoWeekBounds, launchDayBounds, weekKey } from './launch-events'
import { backingVelocity, decayedVelocity, rankedBoard } from './ranking'

/** The six keys, in the tab-bar order. */
const KEYS = ['today', 'week', 'month', 'rising', 'upcoming', 'winners'] as const

function launch(slug: string, publishedAt: string, extra: Partial<BoardLaunch> = {}): BoardLaunch {
    return { slug, publishedAt: new Date(publishedAt), votes: 0, comments: 0, status: 'live', ...extra }
}

const DAY = 24 * 60 * 60 * 1000
/** Fixed UTC wall clock (Wednesday of 2026-W51) so fixtures never cross a day or week boundary. */
const FIXED_NOW = Date.parse('2026-12-16T12:00:00.000Z')
const ago = (days: number) => new Date(FIXED_NOW - days * DAY).toISOString()
const ahead = (days: number) => new Date(FIXED_NOW + days * DAY).toISOString()

/** Live entries only, far enough in the past to be outside every wall-clock window. */
const LIVE: BoardLaunch[] = [
    launch('a-newest', ago(2200), { votes: 10 }),
    launch('a-older', ago(2212), { votes: 100 }),
]

/** Scheduled entries on two different future weeks, plus two live rows in two past weeks. */
const SCHEDULED: BoardLaunch[] = [
    launch('b-live-old', ago(10), { votes: 3 }),
    launch('b-live-new', ago(2), { votes: 4 }),
    launch('b-scheduled-1', ahead(30), { status: 'scheduled', votes: 5 }),
    launch('b-scheduled-2', ahead(40), { status: 'scheduled', votes: 5 }),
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
            const counts = boardCounts(fixture, FIXED_NOW)
            for (const key of KEYS) {
                assert.strictEqual(
                    boardRows(key, fixture, FIXED_NOW).length,
                    counts[key],
                    `${key}: the count must be the length of the rows, never a separate number`,
                )
            }
        })
    }

    it('returns the exact rows each board is expected to hold', () => {
        // Live-only fixture: a-newest, 2,200 days back. Today (calendar day,
        // ruling #7), Week (calendar, #6a) and Month (F13) all count from the
        // wall clock now, so a fixture years in the past holds no rows on any of
        // them: today 1 -> 0, week 1 -> 0, month 2 -> 0.
        assert.deepStrictEqual(boardCounts(LIVE, FIXED_NOW), {
            today: 0,
            week: 0,
            month: 0,
            rising: 2,
            upcoming: 0,
            winners: 2,
        })
        assert.strictEqual(boardRows('today', LIVE, FIXED_NOW).length, 0, 'a-newest is on no wall-clock window; the page shows its fallback instead')
    })
})

describe('scheduled launches stay on the boards that show them', () => {
    const liveOnlyFixture = SCHEDULED.filter((entry) => entry.status !== 'scheduled')

    it('leaves Today, This week and Month unchanged', () => {
        const full = boardCounts(SCHEDULED, FIXED_NOW)
        const live = boardCounts(liveOnlyFixture, FIXED_NOW)
        assert.strictEqual(full.today, live.today)
        assert.strictEqual(full.week, live.week)
        assert.strictEqual(full.month, live.month)

        for (const rows of [
            boardRows('today', SCHEDULED, FIXED_NOW),
            boardRows('week', SCHEDULED, FIXED_NOW),
            boardRows('month', SCHEDULED, FIXED_NOW),
        ] as Row[][]) {
            assert.ok(!slugs(rows).includes('b-scheduled-1'), 'a scheduled entry never reaches the day boards')
        }
    })

    it('appears on Upcoming only — never Rising or Winners, counts included (M5/SCR-27)', () => {
        const full = boardCounts(SCHEDULED, FIXED_NOW)
        const live = boardCounts(liveOnlyFixture, FIXED_NOW)
        // M5 (AUDIT-1213): Rising is sold as "gaining fastest backing" and its
        // empty state already says momentum is measured from live launches, so a
        // scheduled entry (no backing yet possible in rank terms) takes no
        // ranked position there. Upcoming is the board that owns scheduled rows.
        assert.strictEqual(full.rising, live.rising, 'Rising is live-only: scheduled entries add no ranked rows or count')
        assert.ok(full.upcoming > live.upcoming, 'Upcoming includes scheduled entries')
        // B1 (2026-12-11): Winners is live-only, so the facts rank and the winners
        // archive crown the same launch. Scheduled rows change no winner week.
        assert.strictEqual(full.winners, live.winners, 'a scheduled launch can never win its week')

        assert.ok(!slugs(boardRows('rising', SCHEDULED, FIXED_NOW)).includes('b-scheduled-1'), 'a scheduled entry never ranks on Rising')
        assert.ok(!slugs(boardRows('rising', SCHEDULED, FIXED_NOW)).includes('b-scheduled-2'), 'a scheduled entry never ranks on Rising')
        assert.ok(slugs(boardRows('upcoming', SCHEDULED, FIXED_NOW)).includes('b-scheduled-1'))
        assert.ok(!slugs(boardRows('winners', SCHEDULED, FIXED_NOW)).includes('b-scheduled-1'))
    })

    it('keeps a would-be runaway scheduled entry out of every ranked Rising position (M5/SCR-27)', () => {
        const runaway = launch('runaway-scheduled', ahead(3), { status: 'scheduled', votes: 999 })
        const fixture = [...liveOnlyFixture, runaway]
        // Negative control: the pre-M5 all-launches decayed-velocity sort puts the
        // future entry first (its age clamps to zero, so no decay and a 1-day
        // divisor), which is the defect. The fixture must separate the two rules.
        const anchor = Math.max(...fixture.map((entry) => entry.publishedAt.valueOf()))
        const velocity = (entry: BoardLaunch) =>
            decayedVelocity(backingVelocity(entry, anchor), entry.publishedAt, anchor)
        const oldOrder = [...fixture].sort((a, b) => velocity(b) - velocity(a)).map((entry) => entry.slug)
        assert.strictEqual(oldOrder[0], 'runaway-scheduled', 'fixture separates: the old sort ranked the scheduled entry #1')

        const rising = slugs(boardRows('rising', fixture, FIXED_NOW))
        assert.ok(!rising.includes('runaway-scheduled'), 'live-only Rising excludes the scheduled entry entirely')
        assert.deepStrictEqual(
            rising,
            slugs(boardRows('rising', liveOnlyFixture, FIXED_NOW)),
            'live Rising order is unchanged by adding the scheduled entry',
        )
    })
})

describe('each board keeps its own clock', () => {
    it('anchors Month on the wall clock, not the newest launch', () => {
        // F13: the whole LIVE fixture is years before today, so a wall-clock
        // window holds nothing — the count that used to be 2 on the newest-live
        // anchor is now 0, and the page shows its dated fallback instead.
        assert.strictEqual(LIVE.filter((entry) => isIn30dWindow(entry.publishedAt, FIXED_NOW)).length, 0)
        assert.strictEqual(boardRows('month', LIVE, FIXED_NOW).length, 0)
        assert.strictEqual(boardClock('month', LIVE, FIXED_NOW), FIXED_NOW)

        // SCHEDULED's live entries (ago 10 and ago 2) sit inside the wall-clock
        // window; its scheduled entries stay off Month via liveOnly.
        assert.deepStrictEqual(slugs(boardRows('month', SCHEDULED, FIXED_NOW)), ['b-live-old', 'b-live-new'])
    })

    it('anchors Rising on the newest launch, not the wall clock', () => {
        const anchored = slugs(boardRows('rising', LIVE, FIXED_NOW))
        assert.deepStrictEqual(anchored, ['a-newest', 'a-older'])

        // The same sort on the wall clock flips the order, so the assertion above
        // is evidence of the anchor and not of a coincidence in the fixtures.
        const now = FIXED_NOW
        const velocity = (entry: BoardLaunch) =>
            decayedVelocity(backingVelocity(entry, now), entry.publishedAt, now)
        const wallClock = [...LIVE].sort((a, b) => velocity(b) - velocity(a)).map((entry) => entry.slug)
        assert.notDeepStrictEqual(anchored, wallClock)
    })

    it('anchors Rising on the newest LIVE launch — a scheduled future entry moves neither clock nor order (M5)', () => {
        const newestLiveAt = Math.max(
            ...SCHEDULED.filter((entry) => entry.status !== 'scheduled').map((entry) => entry.publishedAt.valueOf()),
        )
        assert.strictEqual(boardClock('rising', SCHEDULED, FIXED_NOW), newestLiveAt, 'the scheduled anchor is gone with the scheduled rows')
        assert.deepStrictEqual(
            slugs(boardRows('rising', SCHEDULED, FIXED_NOW)),
            slugs(boardRows('rising', SCHEDULED.filter((entry) => entry.status !== 'scheduled'), FIXED_NOW)),
            'adding scheduled entries cannot reorder the live Rising board',
        )
    })

    it('anchors Upcoming on the real clock, not the newest entry', () => {
        // The newest entry is b-scheduled-2, forty days ahead. A filter anchored
        // there would call every entry past and return nothing, so a scheduled
        // launch that is still ahead of the real clock proves the board's anchor.
        assert.strictEqual(boardClock('upcoming', SCHEDULED, FIXED_NOW), FIXED_NOW)
        const upcoming = slugs(boardRows('upcoming', SCHEDULED, FIXED_NOW))
        assert.ok(upcoming.includes('b-scheduled-1'))
        assert.deepStrictEqual(upcoming, ['b-scheduled-1', 'b-scheduled-2'])
    })
})

describe('the month fallback is the newest live launch, dated', () => {
    it('returns the newest live launch on the years-old fixture', () => {
        assert.strictEqual(monthFallback(LIVE)?.slug, 'a-newest')
    })

    it('ignores scheduled entries newer than every live launch', () => {
        // b-scheduled-1/2 publish after b-live-new, but a scheduled slot is not a
        // launch the fallback may show as "the most recent launch".
        assert.strictEqual(monthFallback(SCHEDULED)?.slug, 'b-live-new')
    })

    it('returns null when there is no live launch at all', () => {
        assert.strictEqual(monthFallback([]), null)
        assert.strictEqual(
            monthFallback(SCHEDULED.filter((entry) => entry.status === 'scheduled')),
            null,
        )
    })
})

describe('the week board is anchored on the wall-clock calendar week', () => {
    // Timezone basis, pinned: UTC, Monday-first ISO weeks — the basis weekKey and
    // isoWeekBounds already use (launch-events.ts). This unit introduces no second
    // week definition; calendarWeekStart/nextWeekStart must agree with them.
    const weekNow = FIXED_NOW // Wednesday of 2026-W51 (Mon 2026-12-14 .. Sun 2026-12-20)
    const { monday } = isoWeekBounds(weekNow)
    const at = (offsetMs: number) => new Date(monday.valueOf() + offsetMs).toISOString()
    const fixture = [
        launch('prev-sunday', at(-1), { votes: 9 }),
        launch('this-monday', at(0), { votes: 1 }),
        launch('midweek', at(2 * DAY), { votes: 2 }),
        launch('next-monday', at(7 * DAY), { votes: 3 }),
    ]

    it('includes this Monday 00:00 and midweek; excludes last Sunday and next Monday', () => {
        assert.strictEqual(boardClock('week', fixture, weekNow), monday.valueOf())
        assert.deepStrictEqual(slugs(boardRows('week', fixture, weekNow)).sort(), ['midweek', 'this-monday'])
    })

    it('negative control: the old trailing-7d window from the newest launch WOULD include prev-sunday', () => {
        // The pre-ruling CLOCKS.week behaviour, reconstructed: newest live - 7d.
        // On this sub-fixture (newest = midweek) prev-sunday sits within 7 days
        // before it, so a trailing window includes it — this separates the two
        // anchors, and restoring the trailing clock must red the boundary test.
        const sub = fixture.filter((entry) => entry.slug !== 'next-monday')
        const newest = Math.max(...sub.map((entry) => entry.publishedAt.valueOf()))
        const trailing = sub.filter((entry) => entry.publishedAt.valueOf() >= newest - 7 * DAY).map((entry) => entry.slug)
        assert.ok(trailing.includes('prev-sunday'), 'the fixture really does separate trailing from calendar')
        assert.ok(!slugs(boardRows('week', sub, weekNow)).includes('prev-sunday'))
    })

    it('uses the wall clock, not the newest launch: a newest launch 40 days old leaves the week empty', () => {
        assert.deepStrictEqual(boardRows('week', [launch('old', ago(40))], weekNow), [])
    })

    it('keeps scheduled entries off the calendar week even inside it', () => {
        const rows = boardRows('week', [...fixture, launch('sched-monday', at(DAY), { status: 'scheduled' })], weekNow)
        assert.ok(!slugs(rows).includes('sched-monday'))
    })

    it('rolls over cleanly at UTC Monday 00:00 and across the ISO year boundary', () => {
        const rolloverFixture = [
            launch('w50-sunday', '2026-12-13T23:59:59.999Z'),
            launch('w51-monday', '2026-12-14T00:00:00.000Z'),
        ]
        assert.deepStrictEqual(
            slugs(boardRows('week', rolloverFixture, Date.parse('2026-12-13T23:59:59.999Z'))),
            ['w50-sunday'],
        )
        assert.deepStrictEqual(
            slugs(boardRows('week', rolloverFixture, Date.parse('2026-12-14T00:00:00.000Z'))),
            ['w51-monday'],
        )

        const yearRolloverFixture = [
            launch('w53-sunday', '2027-01-03T23:59:59.999Z'),
            launch('w01-monday', '2027-01-04T00:00:00.000Z'),
        ]
        assert.deepStrictEqual(
            slugs(boardRows('week', yearRolloverFixture, Date.parse('2027-01-03T23:59:59.999Z'))),
            ['w53-sunday'],
        )
        assert.deepStrictEqual(
            slugs(boardRows('week', yearRolloverFixture, Date.parse('2027-01-04T00:00:00.000Z'))),
            ['w01-monday'],
        )
    })

    it('calendarWeekStart/nextWeekStart agree with isoWeekBounds and weekKey, year boundary included', () => {
        const cases: Array<[string, string, string]> = [
            // [inside the week, its Monday 00:00 UTC, next Monday 00:00 UTC]
            ['2026-12-07T00:00:00.000Z', '2026-12-07T00:00:00.000Z', '2026-12-14T00:00:00.000Z'], // Monday exactly
            ['2026-12-13T23:59:59.999Z', '2026-12-07T00:00:00.000Z', '2026-12-14T00:00:00.000Z'], // Sunday end
            ['2026-12-31T12:00:00.000Z', '2026-12-28T00:00:00.000Z', '2027-01-04T00:00:00.000Z'], // Thu of ISO W53
        ]
        for (const [inside, start, next] of cases) {
            const now = Date.parse(inside)
            assert.strictEqual(calendarWeekStart(now), Date.parse(start), `${inside} starts ${start}`)
            assert.strictEqual(nextWeekStart(now), Date.parse(next), `${inside} closes ${next}`)
            assert.strictEqual(isoWeekBounds(now).monday.valueOf(), Date.parse(start))
            assert.strictEqual(weekKey(calendarWeekStart(now)), weekKey(now), 'start and inside share one ISO week key')
        }
        assert.strictEqual(weekKey(nextWeekStart(Date.parse('2026-12-31T12:00:00.000Z'))), '2027-W01')
    })

    it('weekBounds prints the calendar Monday..Sunday range of the current week', () => {
        const fixed = Date.parse('2026-12-09T12:00:00.000Z') // Wednesday of 2026-W50
        const { today, weekAgo } = weekBounds(fixed)
        assert.strictEqual(weekAgo.toISOString(), '2026-12-07T00:00:00.000Z')
        assert.strictEqual(today, '2026-12-13', 'the range end field carries the Sunday, so weekKey/range in the page stay truthful')
        assert.strictEqual(weekKey(today), '2026-W50')
    })
})

describe('the week fallback is the newest live launch, dated', () => {
    it('returns the newest live launch on the years-old fixture', () => {
        assert.strictEqual(weekFallback(LIVE)?.slug, 'a-newest')
    })

    it('ignores scheduled entries newer than every live launch', () => {
        assert.strictEqual(weekFallback(SCHEDULED)?.slug, 'b-live-new')
    })

    it('returns null when there is no live launch at all', () => {
        assert.strictEqual(weekFallback([]), null)
        assert.strictEqual(
            weekFallback(SCHEDULED.filter((entry) => entry.status === 'scheduled')),
            null,
        )
    })
})

describe('the today board is anchored on the wall-clock calendar day (UTC)', () => {
    // Timezone basis, pinned: the UTC calendar day via toISOString slice — the
    // same day truncation weekKey uses (launch-events.ts). Pinned to a fixed UTC
    // day so UTC midnight rollover during a test run can never desynchronise the
    // fixture from the clock.
    const dayNow = FIXED_NOW // 2026-12-16T12:00:00.000Z
    const start = Date.UTC(2026, 11, 16)
    const at = (ms: number) => new Date(ms).toISOString()
    const dayFixture = [
        launch('yesterday-end', at(start - 1)),
        launch('today-start', at(start)),
        launch('today-late', at(start + DAY - 1)),
        launch('tomorrow-start', at(start + DAY)),
    ]

    it('includes today 00:00 UTC through today 23:59:59.999; excludes yesterday and tomorrow', () => {
        assert.deepStrictEqual(
            slugs(todayLaunches(dayFixture, dayNow)).sort(),
            ['today-late', 'today-start'],
        )
        assert.deepStrictEqual(slugs(boardRows('today', dayFixture, dayNow)).sort(), ['today-late', 'today-start'])
    })

    it('rolls over cleanly at UTC midnight', () => {
        const beforeMidnight = Date.parse('2026-12-15T23:59:59.999Z')
        const atMidnight = Date.parse('2026-12-16T00:00:00.000Z')
        assert.deepStrictEqual(slugs(todayLaunches(dayFixture, beforeMidnight)), ['yesterday-end'])
        assert.deepStrictEqual(slugs(todayLaunches(dayFixture, atMidnight)).sort(), ['today-late', 'today-start'])
    })

    it('negative control: the old newest-live-day filter WOULD return yesterday-only rows as "today"', () => {
        // Pre-ruling todayLaunches, reconstructed: published ISO date equals the
        // newest LIVE launch's day. On a yesterday-only library that calls
        // yesterday "today" — restoring that filter must red the pin above.
        const sub = [launch('yesterday-only', at(start - DAY + 3600000))]
        const { today } = launchDayBounds(sub)
        const trailing = sub.filter((entry) => entry.publishedAt.toISOString().slice(0, 10) === today)
        assert.strictEqual(trailing.length, 1, 'the fixture really does separate trailing-day from calendar-day')
        assert.deepStrictEqual(todayLaunches(sub, dayNow), [])
    })

    it('keeps scheduled entries off today even inside the day window', () => {
        const rows = todayLaunches(
            [...dayFixture, launch('sched-today', at(start + 3600000), { status: 'scheduled' })],
            dayNow,
        )
        assert.ok(!slugs(rows).includes('sched-today'))
    })

    it('boardClock(today) defaults to the wall clock now and honours explicit nowMs injection', () => {
        const before = Date.now()
        const clock = boardClock('today', LIVE)
        const after = Date.now()
        assert.ok(clock >= before && clock <= after, 'today anchors on Date.now() (research §3.1 pick), not newestLive')
        assert.strictEqual(boardClock('today', LIVE, dayNow), dayNow)
    })
})

describe('the today fallback is the newest live launch, dated', () => {
    it('returns the newest live launch on the years-old fixture', () => {
        assert.strictEqual(todayFallback(LIVE)?.slug, 'a-newest')
    })

    it('ignores scheduled entries newer than every live launch', () => {
        assert.strictEqual(todayFallback(SCHEDULED)?.slug, 'b-live-new')
    })

    it('returns null when there is no live launch at all', () => {
        assert.strictEqual(todayFallback([]), null)
        assert.strictEqual(
            todayFallback(SCHEDULED.filter((entry) => entry.status === 'scheduled')),
            null,
        )
    })
})

describe('the today page renders rows, fallback and empty state from one ternary', () => {
    function todayThreeWay(source: string): boolean {
        const rowsBranch = source.indexOf('board.length > 0 ?')
        const fallbackBranch = source.search(/\)\s*:\s*fallback\s*\?\s*\(/)
        const datedLine = source.indexOf('formatDate(fallback.publishedAt)')
        const emptyState = source.indexOf('<EmptyState')
        if (rowsBranch < 0 || fallbackBranch < 0 || datedLine < 0 || emptyState < 0) return false
        if (!(rowsBranch < fallbackBranch && fallbackBranch < datedLine && datedLine < emptyState)) return false
        if ((source.match(/<EmptyState/g) ?? []).length !== 1) return false
        if (/\{\s*fallback\s*(?:&&|!==|!=)/.test(source)) return false
        if (/\{\s*board\.length === 0\s*&&/.test(source)) return false
        return true
    }

    const pageSource = () =>
        withoutComments(readFileSync(new URL('../pages/launches/index.astro', import.meta.url), 'utf8'))

    it('keeps one ternary on the real page so the three states cannot co-occur', () => {
        const src = pageSource()
        assert.match(
            src,
            /const fallback = board\.length === 0 \? todayFallback\(launches\) : null/,
            'the fallback is computed from the raw list only for an empty board',
        )
        assert.match(
            src,
            /Nothing today yet\. Showing the most recent launch, from/,
            'the fallback branch carries its dated line beside the row',
        )
        assert.strictEqual(todayThreeWay(src), true, 'rows, then fallback, then EmptyState — in one ternary')
    })

    it('negative control: a trailing second EmptyState fails the extraction', () => {
        const trailing = [
            '{board.length > 0 ? (<ol />) : fallback ? (<p>{formatDate(fallback.publishedAt)}</p>) : (<EmptyState title="No launches today yet" />)}',
            '<EmptyState title="No launches today yet" />',
        ].join('\n')
        assert.strictEqual(todayThreeWay(trailing), false)
    })

    it('negative control: a standalone fallback !== null block fails the extraction', () => {
        const standalone = [
            '{board.length > 0 ? (<ol />) : fallback ? (<p>{formatDate(fallback.publishedAt)}</p>) : (<EmptyState title="No launches today yet" />)}',
            '{fallback !== null && <p>extra</p>}',
        ].join('\n')
        assert.strictEqual(todayThreeWay(standalone), false)
    })
})

describe('the far-future week is generated, beyond-next weeks are not', () => {
    const fixedNow = Date.parse('2026-12-12T15:00:00.000Z') // Saturday of 2026-W50
    const launched = [
        launch('w45', '2026-11-04T10:00:00.000Z'),
        launch('w46', '2026-11-11T10:00:00.000Z'),
    ]

    it('nextWeekKey is the ISO week after the current one, year boundary included', () => {
        assert.strictEqual(nextWeekKey(fixedNow), '2026-W51')
        assert.strictEqual(nextWeekKey(Date.parse('2026-12-31T12:00:00.000Z')), '2027-W01')
    })

    it('archiveWeekPaths appends only the next week to the launched weeks, deduped and sorted', () => {
        assert.deepStrictEqual(archiveWeekPaths(launched, fixedNow), ['2026-W45', '2026-W46', '2026-W51'])
        assert.deepStrictEqual(archiveWeekPaths([], fixedNow), ['2026-W51'], 'even an empty library generates the far-future page')
        assert.deepStrictEqual(
            archiveWeekPaths([launch('next-live', '2026-12-16T10:00:00.000Z')], fixedNow),
            ['2026-W51'],
            'no duplicate when a live launch already sits in the next week',
        )
        assert.ok(
            !archiveWeekPaths(launched, fixedNow).includes('2026-W52'),
            'beyond-next weeks stay unrouted (honest 404), never enumerated',
        )
    })

    it('the archive page builds paths only through archiveWeekPaths and renders the designed empty branch', () => {
        const src = withoutComments(
            readFileSync(new URL('../pages/launches/week/[week].astro', import.meta.url), 'utf8'),
        )
        assert.match(src, /archiveWeekPaths\(launches\)/, 'paths come from the module helper (research §3.2/§4.6)')
        assert.match(src, /board\.length > 0/, 'the winner link is gated on rows existing (crash guard, research §2)')
        assert.match(src, /<EmptyState/, 'an empty generated week renders the designed state, not a bare list')
        assert.match(src, /Nothing scheduled yet/, 'far-future copy states the fact before the CTA (research verbatim)')
        assert.doesNotMatch(src, /2026-W\d\d/, 'no fabricated week key is hardcoded in the page')
    })

    it('the sitemap never enumerates week-archive URLs, so the next week stays out by construction', () => {
        const sitemap = readFileSync(new URL('./sitemap-pages.ts', import.meta.url), 'utf8')
        assert.doesNotMatch(sitemap, /archiveWeekPaths|nextWeekKey/, 'sitemap does not read the far-future helper')
        assert.doesNotMatch(sitemap, /\/launches\/week\/\$\{/, 'no week-archive URL template in the sitemap source')
    })

    it('winners pages are never generated for the empty week (paths stay weeklyWinners keys)', () => {
        const winners = readFileSync(new URL('../pages/launches/winners/[week].astro', import.meta.url), 'utf8')
        assert.match(winners, /weeklyWinners\(launches\)/)
        assert.doesNotMatch(winners, /archiveWeekPaths/)
    })
})

describe('railWinner: the last completed week, module-owned (option B)', () => {
    // Explicit ISO weeks: 2026-W50 (Mon 7 Dec .. Sun 13 Dec) and 2026-W51 (Mon 14 Dec .. Sun 20 Dec).
    const lib = [
        launch('last-winner', '2026-12-08T12:00:00.000Z', { votes: 50 }), // Tue of 2026-W50
        launch('last-second', '2026-12-09T12:00:00.000Z', { votes: 30 }), // Wed of 2026-W50
        launch('last-third', '2026-12-10T12:00:00.000Z', { votes: 10 }), // Thu of 2026-W50
        launch('this-week', '2026-12-14T12:00:00.000Z', { votes: 99 }), // Mon of 2026-W51
    ]

    it('picks the newest completed week winner with its runners-up', () => {
        const rail = railWinner(lib, Date.parse('2026-12-16T12:00:00.000Z'))
        assert.ok(rail)
        assert.strictEqual(rail.week, '2026-W50')
        assert.strictEqual(rail.winner.slug, 'last-winner')
        assert.notStrictEqual(rail.week, '2026-W51', 'never the current week')
        assert.deepStrictEqual(rail.places.map((l) => l.slug), ['last-second', 'last-third'])
    })

    it('stays deterministic on Monday and Tuesday of the current week', () => {
        for (const dayIso of ['2026-12-14T00:00:00.000Z', '2026-12-15T12:00:00.000Z']) {
            const rail = railWinner(lib, Date.parse(dayIso))
            assert.ok(rail)
            assert.strictEqual(rail.week, '2026-W50')
            assert.strictEqual(rail.winner.slug, 'last-winner')
            assert.deepStrictEqual(rail.places.map((l) => l.slug), ['last-second', 'last-third'])
        }
    })

    it('handles the ISO year boundary (2026-W53 -> 2027-W01)', () => {
        const yearBoundaryLib = [
            launch('w53-winner', '2026-12-31T12:00:00.000Z', { votes: 60 }), // Thu of 2026-W53
            launch('w53-second', '2027-01-01T12:00:00.000Z', { votes: 25 }), // Fri of 2026-W53
            launch('w01-current', '2027-01-04T12:00:00.000Z', { votes: 99 }), // Mon of 2027-W01
        ]
        const rail = railWinner(yearBoundaryLib, Date.parse('2027-01-04T00:00:00.000Z'))
        assert.ok(rail)
        assert.strictEqual(rail.week, '2026-W53')
        assert.strictEqual(rail.winner.slug, 'w53-winner')
        assert.deepStrictEqual(rail.places.map((l) => l.slug), ['w53-second'])
    })

    it('returns null when no completed week has a winner (quiet catalogue)', () => {
        assert.strictEqual(
            railWinner([launch('only-this-week', '2026-12-14T12:00:00.000Z', { votes: 5 })], FIXED_NOW),
            null,
        )
        assert.strictEqual(railWinner([], FIXED_NOW), null)
    })
})

describe('the week page renders rows, fallback and empty state from one ternary', () => {
    /**
     * The week analogue of the month guard below: rows first, fallback (with its
     * dated line) second, EmptyState last, in one ternary, so the three states
     * cannot co-occur. A standalone fallback block or a second EmptyState fails.
     */
    function weekThreeWay(source: string): boolean {
        const rowsBranch = source.indexOf('board.length > 0 ?')
        const fallbackBranch = source.search(/\)\s*:\s*fallback\s*\?\s*\(/)
        const datedLine = source.indexOf('formatDate(fallback.publishedAt)')
        const emptyState = source.indexOf('<EmptyState')
        if (rowsBranch < 0 || fallbackBranch < 0 || datedLine < 0 || emptyState < 0) return false
        if (!(rowsBranch < fallbackBranch && fallbackBranch < datedLine && datedLine < emptyState)) return false
        if ((source.match(/<EmptyState/g) ?? []).length !== 1) return false
        if (/\{\s*fallback\s*(?:&&|!==|!=)/.test(source)) return false
        if (/\{\s*board\.length === 0\s*&&/.test(source)) return false
        return true
    }

    const pageSource = () =>
        withoutComments(readFileSync(new URL('../pages/launches/week.astro', import.meta.url), 'utf8'))

    it('keeps one ternary on the real page so the three states cannot co-occur', () => {
        const src = pageSource()
        assert.match(
            src,
            /const fallback = board\.length === 0 \? weekFallback\(launches\) : null/,
            'the fallback is computed from the raw list only for an empty board',
        )
        assert.match(
            src,
            /Nothing this week yet\. Showing the most recent launch, from/,
            'the fallback branch carries its dated line beside the row',
        )
        assert.strictEqual(weekThreeWay(src), true, 'rows, then fallback, then EmptyState — in one ternary')
    })

    it('negative control: a trailing second EmptyState fails the extraction', () => {
        const trailing = [
            '{board.length > 0 ? (<ol />) : fallback ? (<p>{formatDate(fallback.publishedAt)}</p>) : (<EmptyState title="Quiet week" />)}',
            '<EmptyState title="Quiet week" />',
        ].join('\n')
        assert.strictEqual(weekThreeWay(trailing), false)
    })

    it('negative control: a standalone fallback !== null block fails the extraction', () => {
        const standalone = [
            '{board.length > 0 ? (<ol />) : fallback ? (<p>{formatDate(fallback.publishedAt)}</p>) : (<EmptyState title="Quiet week" />)}',
            '{fallback !== null && <p>extra</p>}',
        ].join('\n')
        assert.strictEqual(weekThreeWay(standalone), false)
    })
})

describe('the month page renders rows, fallback and empty state from one ternary', () => {
    /**
     * Extraction over source text: true only when the page has the rows branch
     * first, the fallback branch (with its dated line) second and EmptyState
     * last, with no standalone fallback or empty-state renderings outside it.
     * The l57 doubled render — a `{fallback && …}` block outside the ternary
     * plus a separate `{board.length === 0 && <EmptyState …>}` — must fail this.
     */
    function monthThreeWay(source: string): boolean {
        const rowsBranch = source.indexOf('board.length > 0 ?')
        const fallbackBranch = source.search(/\)\s*:\s*fallback\s*\?\s*\(/)
        const datedLine = source.indexOf('formatDate(fallback.publishedAt)')
        const emptyState = source.indexOf('<EmptyState')
        if (rowsBranch < 0 || fallbackBranch < 0 || datedLine < 0 || emptyState < 0) return false
        if (!(rowsBranch < fallbackBranch && fallbackBranch < datedLine && datedLine < emptyState)) return false
        if ((source.match(/<EmptyState/g) ?? []).length !== 1) return false
        if (/\{\s*fallback\s*(?:&&|!==|!=)/.test(source)) return false
        if (/\{\s*board\.length === 0\s*&&/.test(source)) return false
        return true
    }

    const pageSource = () =>
        withoutComments(readFileSync(new URL('../pages/launches/month.astro', import.meta.url), 'utf8'))

    it('keeps one ternary on the real page so the three states cannot co-occur', () => {
        const src = pageSource()
        assert.match(
            src,
            /const fallback = board\.length === 0 \? monthFallback\(launches\) : null/,
            'the fallback is computed from the raw list only for an empty board',
        )
        assert.match(
            src,
            /Nothing in the last thirty days\. Showing the most recent launch, from/,
            'the fallback branch carries its dated line beside the row',
        )
        assert.strictEqual(monthThreeWay(src), true, 'rows, then fallback, then EmptyState — in one ternary')
    })

    it('negative control: a trailing second EmptyState fails the extraction', () => {
        const trailing = [
            '{board.length > 0 ? (<ol />) : fallback ? (<p>{formatDate(fallback.publishedAt)}</p>) : (<EmptyState title="Quiet month" />)}',
            '<EmptyState title="Quiet month" />',
        ].join('\n')
        assert.strictEqual(
            monthThreeWay(trailing),
            false,
            'a second unconditional EmptyState outside the ternary must not pass',
        )
    })

    it('negative control: a standalone fallback !== null block fails the extraction', () => {
        const standalone = [
            '{board.length > 0 ? (<ol />) : fallback ? (<p>{formatDate(fallback.publishedAt)}</p>) : (<EmptyState title="Quiet month" />)}',
            '{fallback !== null && <p>extra</p>}',
        ].join('\n')
        assert.strictEqual(
            monthThreeWay(standalone),
            false,
            'a standalone fallback render beside the ternary must not pass',
        )
    })

    it('negative control: the l57 doubled render fails the extraction', () => {
        const doubled = [
            '{fallback && <p class="method-note">Nothing in the last thirty days. Showing the most recent launch, from {formatDate(fallback.publishedAt)}.</p>}',
            '<ol class="launch-rows"><LaunchRow launch={fallback} /></ol>',
            '{board.length === 0 && <EmptyState title="Quiet month" />}',
        ].join('\n')
        assert.strictEqual(
            monthThreeWay(doubled),
            false,
            'fallback and EmptyState rendered side by side must not pass the three-way guard',
        )
    })
})

describe('no board page keeps a private copy of its filter or its count', () => {
    /**
     * How each page gets its rows. Today cannot call `boardRows` because the
     * rank must come from `rankedBoard` (scripts/launch-row-guards.test.ts), so
     * it calls the module's own filter and ranks those; every other
     * board reads its rows straight from `boardRows`.
     */
    const PAGES: Record<string, RegExp[]> = {
        index: [
            /todayLaunches\(launches\)/,
            /rankedBoard\(todays\)/,
        ],
        week: [/boardRows\('week', launches\)/],
        month: [/boardRows\('month', launches\)/],
        rising: [/boardRows\('rising', launches\)/],
        upcoming: [/boardRows\('upcoming', launches\)/],
        'winners/index': [/boardRows\('winners', launches\)/],
    }
    const PRIVATE_FILTERS = [/isIn30dWindow\(/, /isUpcoming\(/, /weeklyWinners\(/, /launchDayBounds\(/]
    const read = (file: string) =>
        withoutComments(readFileSync(new URL(`../pages/launches/${file}.astro`, import.meta.url), 'utf8'))

    for (const [file, rows] of Object.entries(PAGES)) {
        it(`${file} goes through launch-boards and holds one raw launch list`, () => {
            const src = read(file)
            for (const row of rows) assert.match(src, row, `${file} reads its rows from the module`)
            assert.match(src, /boardCounts\(launches\)/, `${file} reads its count from the module`)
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

describe('the Today page ranks the very rows the count is taken on', () => {
    it('builds the same list the module counts, on both fixtures', () => {
        for (const fixture of [LIVE, SCHEDULED]) {
            const ranked = rankedBoard(todayLaunches(fixture, FIXED_NOW))
            assert.deepStrictEqual(
                slugs(ranked),
                slugs(boardRows('today', fixture, FIXED_NOW)),
                'the page and boardRows must produce one list',
            )
        }
    })
})

// Joined from launch-events.test.ts
;(() => {
const countdownParts = _cpLE; const formatDayRange = _fdrLE; const isIn30dWindow = _iwLE; const isScheduled = _isLE; const isUpcoming = _iuLE; const launchDayBounds = _ldbLE; const liveOnly = _loLE; const rankedRecent = _rrLE; const unansweredCount = _ucLE; const weekKey = _wkLE; const weeklyWinners = _wwLE;

describe('weekKey', () => {
    it('maps a Monday to week 01 of its year', () => {
        assert.strictEqual(weekKey('2021-01-04T12:00:00Z'), '2021-W01');
    });

    it('maps Jan 1 (Friday) to the prior year W53', () => {
        assert.strictEqual(weekKey('2021-01-01T12:00:00Z'), '2020-W53');
        assert.strictEqual(weekKey('2020-12-31T12:00:00Z'), '2020-W53');
    });

    it('keeps the seed week together and accepts Date input', () => {
        assert.strictEqual(weekKey('2026-09-07T00:00:00Z'), weekKey('2026-09-09T00:00:00Z'));
        assert.strictEqual(weekKey(new Date('2021-01-04T12:00:00Z')), '2021-W01');
    });
});

describe('formatDayRange', () => {
    it('names both ends of a trailing week in one line', () => {
        assert.strictEqual(
            formatDayRange('2026-11-29T12:00:00Z', '2026-12-05T12:00:00Z'),
            '29 Nov \u2013 5 Dec',
        );
    });

    it('keeps both ends in UTC, so a page rendered in any timezone shows the board it counted', () => {
        // 23:30 UTC is already the next day in IST; the range must not slide.
        assert.strictEqual(
            formatDayRange('2026-12-01T23:30:00Z', '2026-12-02T23:30:00Z'),
            '1 Dec \u2013 2 Dec',
        );
    });
});

describe('countdownParts', () => {
    it('splits 1d 2h 3m 4s exactly', () => {
        const now = Date.UTC(2026, 8, 9, 12, 0, 0);
        const scheduled = now + 86400000 + 2 * 3600000 + 3 * 60000 + 4 * 1000;
        assert.deepStrictEqual(countdownParts(scheduled, now), { days: 1, hours: 2, mins: 3, secs: 4 });
    });

    it('clamps past dates to zeros', () => {
        const now = Date.UTC(2026, 8, 9, 12, 0, 0);
        assert.deepStrictEqual(countdownParts(now - 1000, now), { days: 0, hours: 0, mins: 0, secs: 0 });
        assert.deepStrictEqual(countdownParts(now, now), { days: 0, hours: 0, mins: 0, secs: 0 });
    });
});

describe('weeklyWinners', () => {
    const a = { slug: 'alpha', publishedAt: '2021-01-04T12:00:00Z', votes: 10, comments: 0 };
    const b = { slug: 'beta', publishedAt: '2021-01-04T12:00:00Z', votes: 100, comments: 0 };
    const c = { slug: 'gamma', publishedAt: '2021-01-11T12:00:00Z', votes: 5, comments: 0 };

    it('picks the most votes per finished ISO week', () => {
        const winners = weeklyWinners([a, b, c], '2021-01-20T00:00:00Z');
        assert.strictEqual(winners.size, 2);
        assert.strictEqual(winners.get('2021-W01')?.slug, 'beta');
        assert.strictEqual(winners.get('2021-W02')?.slug, 'gamma');
    });
});

describe('rankedRecent', () => {
    const now = '2026-10-08T12:00:00Z';
    const mk = (slug: string, publishedAt: string) => ({ slug, publishedAt });

    it('keeps only launches inside the window, order preserved', () => {
        const input = [mk('old', '2026-09-01T00:00:00Z'), mk('new', '2026-10-07T00:00:00Z')];
        assert.deepStrictEqual(rankedRecent(input, 7, now).map((l) => l.slug), ['new']);
    });

    it('returns empty when nothing is recent — the caller falls back', () => {
        const input = [mk('old', '2026-09-01T00:00:00Z')];
        assert.deepStrictEqual(rankedRecent(input, 7, now), []);
    });
});

describe('launchDayBounds / liveOnly', () => {
    const liveOld = { slug: 'live-old', publishedAt: '2026-09-09T00:00:00Z', status: 'live' as const };
    const scheduledFuture = { slug: 'scheduled-future', publishedAt: '2027-01-05T00:00:00Z', status: 'scheduled' as const };

    it('anchors on the newest live launch, never on a scheduled one', () => {
        // Regression: a future slotDate used to become the board's "today",
        // hiding every real launch from Today/Week/Month.
        const { today, weekAgo } = launchDayBounds([liveOld, scheduledFuture]);
        assert.strictEqual(today, '2026-09-09');
        assert.strictEqual(weekAgo.toISOString(), '2026-09-02T00:00:00.000Z');
    });

    it('ignores scheduled entries even when they are the only future dates', () => {
        const { today } = launchDayBounds([scheduledFuture]);
        assert.strictEqual(today, '1970-01-01');
    });

    it('liveOnly drops scheduled entries and keeps order', () => {
        const kept = liveOnly([scheduledFuture, liveOld]);
        assert.deepStrictEqual(kept.map((l) => l.slug), ['live-old']);
        assert.strictEqual(isScheduled(scheduledFuture), true);
        assert.strictEqual(isScheduled(liveOld), false);
    });
});

describe('unansweredCount', () => {
    it('counts comments without makerReplyAt', () => {
        assert.strictEqual(
            unansweredCount([
                { makerReplyAt: '2026-09-09T10:00:00Z' },
                {},
                { makerReplyAt: null },
            ]),
            2,
        );
        assert.strictEqual(unansweredCount([]), 0);
    });
});

describe('isUpcoming / isIn30dWindow', () => {
    it('flags future schedules as upcoming', () => {
        const now = '2026-09-09T00:00:00Z';
        assert.strictEqual(isUpcoming({ publishedAt: '2026-09-10T00:00:00Z' }, now), true);
        assert.strictEqual(isUpcoming({ publishedAt: '2026-09-08T00:00:00Z' }, now), false);
        assert.strictEqual(
            isUpcoming(
                { publishedAt: '2026-09-08T00:00:00Z', scheduledAt: '2026-09-12T00:00:00Z' },
                now,
            ),
            true,
        );
    });

    it('keeps the trailing 30 days, past only', () => {
        const now = '2026-09-09T00:00:00Z';
        assert.strictEqual(isIn30dWindow('2026-09-08T00:00:00Z', now), true);
        assert.strictEqual(isIn30dWindow('2026-08-10T00:00:00Z', now), true);
        assert.strictEqual(isIn30dWindow('2026-08-09T00:00:00Z', now), false);
        assert.strictEqual(isIn30dWindow('2026-09-10T00:00:00Z', now), false);
    });
});
})()
