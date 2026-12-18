/**
 * launch-boards — the six launch boards, their rows and their counts in one place.
 *
 * The tab bar now prints a count beside every label (Jay's pick, 6 Dec 2026: keep
 * the six links and add a count to each). A count that is counted anywhere other
 * than the rows it describes drifts the first time a board's filter changes, so
 * this module owns each board's filter and derives the count from the rows it
 * returns: `boardCounts` is `boardRows(key).length` for all six keys, by
 * construction, and a page can only render a count that equals its own board.
 *
 * The pages used to hold private copies of these filters. They now pass the one
 * raw `getFlatLaunches()` list in and render `boardRows(key, launches)`; every
 * page therefore sees the same six counts, so a reader moving between boards
 * never sees a count change under them.
 *
 * Current behaviour is reproduced exactly, including the asymmetry that makes it
 * look wrong on purpose: scheduled (not-yet-live) entries appear on Upcoming
 * only, never on Today, This week, Month, Rising or Winners (B1, 2026-12-11:
 * Winners is live-only, like the launch-page week rank it must agree with;
 * M5/SCR-27, 2026-12-13: Rising is live-only too — it is sold as gaining
 * fastest backing, and a scheduled entry has no backing to gain yet).
 * `liveOnly` lives inside the day/week/rising/month builders and
 * `weeklyWinners`, and the clock anchors differ per board — see `CLOCKS`.
 *
 * Astro-free on purpose: the row builders and the counts are unit-tested, and a
 * page cannot import `astro:content` here.
 */

import {
    isIn30dWindow,
    isUpcoming,
    isoWeekBounds,
    launchEventVelocity,
    liveOnly,
    weekKey,
    weeklyWinners,
} from './launch-events';
import {
    backingVelocity,
    decayedVelocity,
    rankedBoard,
    type RankedLaunch,
    type VotesBySource,
} from './ranking';

/** The six boards, in the order the tab bar shows them. */
export type LaunchBoardKey = 'today' | 'week' | 'month' | 'rising' | 'upcoming' | 'winners';

/**
 * The fields every board reads. `FlatLaunch` carries more; a board only ever
 * needs these, which keeps the builders testable with plain fixtures.
 */
export interface BoardLaunch {
    slug: string;
    publishedAt: Date;
    votes: number;
    comments: number;
    votesBySource?: VotesBySource | null;
    status?: string | null;
    scheduledAt?: Date | string | null;
}

/** One winning week: the ISO week key and the launch that won it. */
export interface WinnerWeek<T> {
    week: string;
    winner: T;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;

/** Epoch ms of the newest launch in the list, whatever its status. */
function newestTime(launches: BoardLaunch[]): number {
    return launches.reduce((max, launch) => Math.max(max, launch.publishedAt.valueOf()), 0);
}

/** Epoch ms of the newest LIVE launch; a scheduled slot never anchors a day board. */
function newestLive(launches: BoardLaunch[]): number {
    return newestTime(liveOnly(launches));
}

/**
 * Monday 00:00 UTC of the ISO week containing `nowMs`, and the next such Monday.
 *
 * The timezone basis is the one `weekKey`/`isoWeekBounds` already use (UTC,
 * Monday-first ISO weeks) — this board introduces no second week definition, and
 * `nextWeekStart` is the close the week page's countdown pill counts down to
 * (decider ruling #6a, 12 Dec 2026: real anchor or no beat).
 */
export function calendarWeekStart(nowMs: number): number {
    return isoWeekBounds(nowMs).monday.valueOf();
}

export function nextWeekStart(nowMs: number): number {
    return calendarWeekStart(nowMs) + WEEK_MS;
}

/** ISO week key of the week after the one containing `nowMs` (the far-future page). */
export function nextWeekKey(nowMs: number = Date.now()): string {
    return weekKey(nextWeekStart(nowMs));
}

/**
 * Each board's clock, in one table.
 *
 * These anchors are not interchangeable and are not "the newest launch" for every
 * board: Winners and Rising anchor on the newest LIVE launch (B1 alignment;
 * Rising live-only since M5, so a scheduled slot anchors neither its rows nor
 * its clock), and Today, Week, Month and Upcoming count from the real clock. Today
 * (ruling #7), Week (ruling #6a) and Month (F13) are the exceptions that prove
 * the copy: their windows are the UTC calendar day / calendar week / last
 * thirty days of the clock, and a quiet day, week or month shows the dated
 * fallback from `todayFallback` / `weekFallback` / `monthFallback` rather than
 * quietly moving the window. A later fix to one board's window is a one-line
 * edit here, and the anchor tests in launch-boards.test.ts fail if a board is
 * silently switched to another clock.
 */
const CLOCKS: Record<LaunchBoardKey, (launches: BoardLaunch[], nowMs?: number) => number> = {
    /** Today counts from the real clock's UTC day; see todayFallback for the quiet-day case. */
    today: (_launches, nowMs = Date.now()) => nowMs,
    /** This week: the wall-clock calendar week (Mon 00:00 UTC); see weekFallback for the quiet-week case. */
    week: (_launches, nowMs = Date.now()) => calendarWeekStart(nowMs),
    /** Month counts from the real clock; see monthFallback for the quiet-month case. */
    month: (_launches, nowMs = Date.now()) => nowMs,
    /** Rising is live-only (M5), so it anchors on the newest LIVE launch. */
    rising: (launches) => newestLive(launches),
    /** Upcoming counts from the real clock, as Month now does. */
    upcoming: (_launches, nowMs = Date.now()) => nowMs,
    /** Winners anchors on the newest LIVE launch (weeklyWinners' own default since B1). */
    winners: (launches) => newestLive(launches),
};

/**
 * A board's clock anchor, exported so a page can build its rows with the same
 * clock the count was taken on.
 */
export function boardClock(key: LaunchBoardKey, launches: BoardLaunch[], nowMs: number = Date.now()): number {
    return CLOCKS[key](launches, nowMs);
}

/**
 * The Today board's filter: live launches published on the wall clock's UTC
 * calendar day (00:00 inclusive to tomorrow 00:00 exclusive; ruling #7).
 * Exported so the page can hand this exact list and clock to `rankedBoard`,
 * the one function allowed to number a board.
 */
export function todayLaunches<T extends BoardLaunch>(launches: T[], nowMs: number = Date.now()): T[] {
    const live = liveOnly(launches);
    const today = new Date(nowMs).toISOString().slice(0, 10);
    return live.filter((launch) => launch.publishedAt.toISOString().slice(0, 10) === today);
}

/**
 * The today board's quiet-day fallback: the newest live launch, or null when
 * nothing live exists — the `monthFallback` shape (ruling #7). Scheduled
 * entries never qualify.
 */
export function todayFallback<T extends BoardLaunch>(launches: T[]): T | null {
    return monthFallback(launches);
}

/** Today's board: the day's live launches, ranked. */
function todayRows<T extends BoardLaunch>(launches: T[], nowMs: number = Date.now()): RankedLaunch<T>[] {
    return rankedBoard(todayLaunches(launches, nowMs), CLOCKS.today(launches, nowMs));
}

/**
 * This week's board: live launches in the current calendar week, Monday 00:00 UTC
 * inclusive to next Monday exclusive — the same ISO week `weekKey` names.
 *
 * The page keeps its own newest-first sort: the date-order guard reads that
 * comparator in the page source, and sorting is neither the filter nor the
 * count this module owns.
 */
function weekRows<T extends BoardLaunch>(launches: T[], nowMs: number = Date.now()): T[] {
    const start = CLOCKS.week(launches, nowMs);
    const end = start + WEEK_MS;
    return liveOnly(launches).filter((launch) => {
        const time = launch.publishedAt.valueOf();
        return time >= start && time < end;
    });
}

/**
 * The week board's quiet-week fallback: the newest live launch, or null when
 * nothing live exists — the `monthFallback` shape one board over (F13/ruling #6a).
 * The page shows it under a dated line naming its day, so the board's "this
 * calendar week" promise stays true while the catalogue's only content stays
 * reachable. Scheduled entries never qualify.
 */
export function weekFallback<T extends BoardLaunch>(launches: T[]): T | null {
    return monthFallback(launches);
}

/** This month's board: live launches inside the wall clock's trailing 30-day window. */
function monthRows<T extends BoardLaunch>(launches: T[], nowMs: number = Date.now()): T[] {
    const now = CLOCKS.month(launches, nowMs);
    return liveOnly(launches).filter((launch) => isIn30dWindow(launch.publishedAt, now));
}

/**
 * The month board's quiet-month fallback: the newest live launch, or null when
 * nothing live exists. The page shows it under a dated line naming its day, so
 * the board's "last thirty days" promise stays true while the catalogue's only
 * content stays reachable (F13). Scheduled entries never qualify.
 */
export function monthFallback<T extends BoardLaunch>(launches: T[]): T | null {
    const live = liveOnly(launches);
    if (live.length === 0) return null;
    return live.reduce((newest, launch) =>
        launch.publishedAt.valueOf() > newest.publishedAt.valueOf() ? launch : newest,
    );
}

/** Rising: live launches only, ranked by decayed backing velocity (M5/SCR-27: a scheduled entry takes no ranked position; Upcoming owns those rows). */
function risingRows<T extends BoardLaunch>(launches: T[]): T[] {
    const now = CLOCKS.rising(launches);
    const velocity = (launch: T) =>
        decayedVelocity(backingVelocity(launch, now), launch.publishedAt, now);
    return [...liveOnly(launches)].sort((a, b) => velocity(b) - velocity(a));
}

/** Upcoming: every launch scheduled after the real clock, soonest first. */
function upcomingRows<T extends BoardLaunch>(launches: T[], nowMs: number = Date.now()): T[] {
    const now = CLOCKS.upcoming(launches, nowMs);
    return launches
        .filter((launch) => isUpcoming(launch, now))
        .sort((a, b) => a.publishedAt.valueOf() - b.publishedAt.valueOf());
}

/** The right rail's last completed week: its winner plus the next two by backing velocity. */
export interface RailWinner<T> {
    week: string;
    winner: T;
    places: T[];
}

/**
 * The rail derivation (decider #10 option B), owned here like every board filter so
 * pages never hold a private copy: the newest week BEFORE `currentWeek` that has a
 * winner, with runners-up from that week's velocity-ranked archive board.
 */
export function railWinner<T extends BoardLaunch>(launches: T[], currentWeek: string): RailWinner<T> | null {
    const winners = weeklyWinners(launches);
    const week = [...winners.keys()].filter((w) => w !== currentWeek).sort().at(-1);
    if (!week) return null;
    const winner = winners.get(week)!;
    const places = archivedWeekBoard(launches, week)
        .filter((launch) => launch.slug !== winner.slug)
        .slice(0, 2);
    return { week, winner, places };
}

/** Winners: one row per ISO week that has a winner, newest week first. */
function winnersRows<T extends BoardLaunch>(launches: T[]): WinnerWeek<T>[] {
    const winners = weeklyWinners(launches, CLOCKS.winners(launches));
    return [...winners.keys()]
        .sort()
        .reverse()
        .map((week) => ({ week, winner: winners.get(week)! }));
}

/**
 * The exact rows a board renders.
 *
 * Today returns ranked rows (the board prints the rank) and Winners one row per
 * week; the rest return the launches the board filters. Week and Month are
 * sorted newest first by their pages, as their date-order guard requires.
 */
export function boardRows<T extends BoardLaunch>(key: 'today', launches: T[], nowMs?: number): RankedLaunch<T>[];
export function boardRows<T extends BoardLaunch>(key: 'winners', launches: T[], nowMs?: number): WinnerWeek<T>[];
export function boardRows<T extends BoardLaunch>(
    key: 'week' | 'month' | 'rising' | 'upcoming',
    launches: T[],
    nowMs?: number,
): T[];
/** The union-key form, for a caller that walks all six keys (boardCounts, tests). */
export function boardRows<T extends BoardLaunch>(
    key: LaunchBoardKey,
    launches: T[],
    nowMs?: number,
): RankedLaunch<T>[] | WinnerWeek<T>[] | T[];
export function boardRows<T extends BoardLaunch>(
    key: LaunchBoardKey,
    launches: T[],
    nowMs: number = Date.now(),
): RankedLaunch<T>[] | WinnerWeek<T>[] | T[] {
    switch (key) {
        case 'today':
            return todayRows(launches, nowMs);
        case 'week':
            return weekRows(launches, nowMs);
        case 'month':
            return monthRows(launches, nowMs);
        case 'rising':
            return risingRows(launches);
        case 'upcoming':
            return upcomingRows(launches, nowMs);
        case 'winners':
            return winnersRows(launches);
    }
}

/**
 * One count per board, read off the rows that board renders.
 *
 * Computed as `boardRows(key, launches).length`, never counted separately, so a
 * count cannot disagree with its board by construction.
 */
export function boardCounts<T extends BoardLaunch>(
    launches: T[],
    nowMs: number = Date.now(),
): Record<LaunchBoardKey, number> {
    return {
        today: boardRows('today', launches, nowMs).length,
        week: boardRows('week', launches, nowMs).length,
        month: boardRows('month', launches, nowMs).length,
        rising: boardRows('rising', launches, nowMs).length,
        upcoming: boardRows('upcoming', launches, nowMs).length,
        winners: boardRows('winners', launches, nowMs).length,
    };
}

/**
 * The this-week board's header window: this calendar week's Monday and Sunday
 * (UTC), so the page prints the ISO week and its exact days without keeping a
 * private copy of the board's clock. The field names are the page's existing
 * ones — `today` carries the range-end Sunday as an ISO date and `weekAgo` the
 * Monday it ranges from — so `weekKey(today)` and `formatDayRange(weekAgo,
 * today)` in the page keep their lines and their meaning stays "the week this
 * board counts". Unlike the newest-live anchor it replaces, this can never fall
 * back to the epoch: an empty board still has a real current week.
 */
export function weekBounds(nowMs: number = Date.now()): { today: string; weekAgo: Date } {
    const { monday, sunday } = isoWeekBounds(nowMs);
    return { today: sunday.toISOString().slice(0, 10), weekAgo: monday };
}

/**
 * Every ISO week that has at least one LIVE launch, ascending (GOAL-15).
 * Scheduled-only weeks never appear: an archive page must hold a real board.
 */
export function launchedWeeks<T extends BoardLaunch>(launches: T[]): string[] {
    const weeks = new Set<string>();
    for (const launch of liveOnly(launches)) weeks.add(weekKey(launch.publishedAt));
    return [...weeks].sort();
}

/**
 * Every week key the archive routes generate: the weeks that have launches,
 * plus exactly the next ISO week — the far-future page (ruling #7), rendered
 * with a designed empty state and no fake rows. Weeks beyond next stay
 * unrouted (honest 404, never enumerated), and a finished empty week is
 * likewise unrouted: no link leads to it and listing it would invent a board
 * that never ran (declined in the build receipt, with evidence). The sitemap
 * never enumerates week-archive URLs and winners pages generate only from
 * `weeklyWinners` keys, so the generated next week stays out of both by
 * construction (pinned in launch-boards.test.ts).
 */
export function archiveWeekPaths<T extends BoardLaunch>(launches: T[], nowMs: number = Date.now()): string[] {
    const weeks = launchedWeeks(launches);
    const next = nextWeekKey(nowMs);
    return weeks.includes(next) ? weeks : [...weeks, next].sort();
}

/**
 * One archived ISO week's board (GOAL-15): its live launches ordered exactly as
 * `weeklyWinners` orders a week — backing velocity desc, then votes desc, then
 * slug asc — anchored on the newest publishedAt overall, weeklyWinners' own
 * default, so archive #1 is the launch that won the week. Unknown week → [].
 */
/**
 * The archive ordering both archive boards share: backing velocity desc, then
 * votes desc, then slug asc — the order `weeklyWinners` crowns a week by, so an
 * archive board's #1 is the launch its week page already crowns. Extracted
 * unchanged from `archivedWeekBoard` when the year archive joined it; a year
 * board introduces no second ranking rule and crowns no yearly winner.
 */
function byBackingVelocity<T extends BoardLaunch>(anchor: number) {
    return (a: T, b: T) => {
        const byVelocity = launchEventVelocity(b, anchor) - launchEventVelocity(a, anchor);
        if (byVelocity !== 0) return byVelocity;
        if (a.votes !== b.votes) return b.votes - a.votes;
        return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    };
}

export function archivedWeekBoard<T extends BoardLaunch>(launches: T[], week: string): T[] {
    const anchor = newestTime(launches);
    return liveOnly(launches)
        .filter((launch) => weekKey(launch.publishedAt) === week)
        .sort(byBackingVelocity<T>(anchor));
}

/**
 * The UTC Monday..Sunday bounds of an ISO week key `YYYY-Www`, the inverse of
 * `weekKey`: 4 January is always in week 1, so week 1's Thursday (and thus its
 * Monday) falls out of the same Thursday rule weekKey uses.
 */
export function isoWeekRange(week: string): { from: Date; to: Date } {
    const match = /^(\d{4})-W(\d{2})$/.exec(week);
    if (!match) throw new Error(`Invalid ISO week: ${week}`);
    const isoYear = Number(match[1]);
    const weekNo = Number(match[2]);
    const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
    const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
    firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
    const mondayW01 = firstThursday.valueOf() - 3 * DAY_MS;
    const from = new Date(mondayW01 + (weekNo - 1) * WEEK_MS);
    return { from, to: new Date(from.valueOf() + 6 * DAY_MS) };
}

/**
 * Every calendar year that has at least one LIVE launch, ascending (GOAL-15's
 * year half) — the year analogue of `launchedWeeks`. Grouping is by the UTC
 * calendar year of `publishedAt`, deliberately not the ISO week year
 * `weekKey` uses: 2025-12-31 and 2026-01-01 share ISO week 2026-W01 yet
 * belong to different calendar years, and a year board must split them.
 * Scheduled-only years never appear: an archive page must hold a real board.
 */
export function launchedYears<T extends BoardLaunch>(launches: T[]): string[] {
    const years = new Set<string>();
    for (const launch of liveOnly(launches)) years.add(launch.publishedAt.toISOString().slice(0, 4));
    return [...years].sort();
}

/** The calendar year after the one containing `nowMs` (the far-future page). */
export function nextYearKey(nowMs: number = Date.now()): string {
    return String(new Date(nowMs).getUTCFullYear() + 1);
}

/**
 * Every year key the year-archive routes generate: the years that have
 * launches, plus exactly the next calendar year — the far-future page,
 * rendered with a designed empty state and no fake rows. Years beyond next
 * and gap years between launched years stay unrouted (honest 404, never
 * enumerated fiction), exactly as `archiveWeekPaths` treats weeks. The
 * sitemap never enumerates year-archive URLs (pinned in
 * year-archive.test.ts), so the generated next year stays out of it too.
 */
export function archiveYearPaths<T extends BoardLaunch>(launches: T[], nowMs: number = Date.now()): string[] {
    const years = launchedYears(launches);
    const next = nextYearKey(nowMs);
    return years.includes(next) ? years : [...years, next].sort();
}

/**
 * One archived calendar year's board (GOAL-15): its live launches ordered
 * exactly as `archivedWeekBoard` orders a week (`byBackingVelocity` above),
 * anchored on the newest publishedAt overall. Unknown, gap or
 * scheduled-only year → []. Row 1 is the year's velocity leader, not a
 * crowned yearly winner: no such rule exists anywhere in the module.
 */
export function archivedYearBoard<T extends BoardLaunch>(launches: T[], year: string): T[] {
    const anchor = newestTime(launches);
    return liveOnly(launches)
        .filter((launch) => launch.publishedAt.toISOString().slice(0, 4) === year)
        .sort(byBackingVelocity<T>(anchor));
}

/**
 * The UTC 1 Jan..31 Dec bounds of a calendar year key `YYYY`. The `to`
 * midnight is 31 Dec's start, the same shape `isoWeekRange` returns for its
 * Sunday, so `formatDayRange(from, to)` prints the year's first and last
 * days truthfully.
 */
export function calendarYearRange(year: string): { from: Date; to: Date } {
    const match = /^(\d{4})$/.exec(year);
    if (!match) throw new Error(`Invalid calendar year: ${year}`);
    const y = Number(match[1]);
    return { from: new Date(Date.UTC(y, 0, 1)), to: new Date(Date.UTC(y, 11, 31)) };
}
