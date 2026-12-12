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
 * look wrong on purpose: scheduled (not-yet-live) entries appear on Rising and
 * Upcoming but never on Today, This week, Month or Winners (B1, 2026-12-11:
 * Winners is live-only, like the launch-page week rank it must agree with).
 * `liveOnly` lives inside the day/week/month builders and `weeklyWinners`,
 * and the clock anchors differ per board — see `CLOCKS`.
 *
 * Astro-free on purpose: the row builders and the counts are unit-tested, and a
 * page cannot import `astro:content` here.
 */

import {
    isIn30dWindow,
    isUpcoming,
    launchDayBounds,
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
 * Each board's clock, in one table.
 *
 * These anchors are not interchangeable and are not "the newest launch" for every
 * board: Today and This week anchor on the newest LIVE launch (a scheduled slot
 * must never move "today" and hide every real launch; Today falls back to the
 * wall clock only when nothing live exists), Winners anchors on the newest LIVE
 * launch (B1 alignment), Rising anchors on the newest launch of any status (it
 * includes scheduled entries), and Month and Upcoming count from the real clock.
 * Month is the exception that proves the copy: its window is the last thirty days
 * of the clock, and a quiet month shows the dated fallback from `monthFallback`
 * rather than quietly moving the window. A later fix to one board's window is a
 * one-line edit here, and the anchor tests in launch-boards.test.ts fail if a
 * board is silently switched to another clock.
 */
const CLOCKS: Record<LaunchBoardKey, (launches: BoardLaunch[]) => number> = {
    /** Today: the newest live launch; wall clock only when there is no live launch at all. */
    today: (launches) => newestLive(launches) || Date.now(),
    /** This week opens seven days before the newest live launch. */
    week: (launches) => newestLive(launches) - WEEK_MS,
    /** Month counts from the real clock; see monthFallback for the quiet-month case. */
    month: () => Date.now(),
    /** Rising includes every launch, so a scheduled slot still anchors it. */
    rising: (launches) => newestTime(launches),
    /** Upcoming counts from the real clock, as Month now does. */
    upcoming: () => Date.now(),
    /** Winners anchors on the newest LIVE launch (weeklyWinners' own default since B1). */
    winners: (launches) => newestLive(launches),
};

/**
 * A board's clock anchor, exported so a page can build its rows with the same
 * clock the count was taken on.
 */
export function boardClock(key: LaunchBoardKey, launches: BoardLaunch[]): number {
    return CLOCKS[key](launches);
}

/**
 * The Today board's filter: live launches published on the newest live
 * launch's day. Exported so the page can hand this exact list and clock to
 * `rankedBoard`, the one function allowed to number a board.
 */
export function todayLaunches<T extends BoardLaunch>(launches: T[]): T[] {
    const live = liveOnly(launches);
    const { today } = launchDayBounds(live);
    return live.filter((launch) => launch.publishedAt.toISOString().slice(0, 10) === today);
}

/** Today's board: the day's live launches, ranked. */
function todayRows<T extends BoardLaunch>(launches: T[]): RankedLaunch<T>[] {
    return rankedBoard(todayLaunches(launches), CLOCKS.today(launches));
}

/**
 * This week's board: live launches from the trailing seven days.
 *
 * The page keeps its own newest-first sort: the date-order guard reads that
 * comparator in the page source, and sorting is neither the filter nor the
 * count this module owns.
 */
function weekRows<T extends BoardLaunch>(launches: T[]): T[] {
    const weekAgo = CLOCKS.week(launches);
    return liveOnly(launches).filter((launch) => launch.publishedAt.valueOf() >= weekAgo);
}

/** This month's board: live launches inside the wall clock's trailing 30-day window. */
function monthRows<T extends BoardLaunch>(launches: T[]): T[] {
    const now = CLOCKS.month(launches);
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

/** Rising: every launch (scheduled included), ranked by decayed backing velocity. */
function risingRows<T extends BoardLaunch>(launches: T[]): T[] {
    const now = CLOCKS.rising(launches);
    const velocity = (launch: T) =>
        decayedVelocity(backingVelocity(launch, now), launch.publishedAt, now);
    return [...launches].sort((a, b) => velocity(b) - velocity(a));
}

/** Upcoming: every launch scheduled after the real clock, soonest first. */
function upcomingRows<T extends BoardLaunch>(launches: T[]): T[] {
    const now = CLOCKS.upcoming(launches);
    return launches
        .filter((launch) => isUpcoming(launch, now))
        .sort((a, b) => a.publishedAt.valueOf() - b.publishedAt.valueOf());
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
export function boardRows<T extends BoardLaunch>(key: 'today', launches: T[]): RankedLaunch<T>[];
export function boardRows<T extends BoardLaunch>(key: 'winners', launches: T[]): WinnerWeek<T>[];
export function boardRows<T extends BoardLaunch>(
    key: 'week' | 'month' | 'rising' | 'upcoming',
    launches: T[],
): T[];
/** The union-key form, for a caller that walks all six keys (boardCounts, tests). */
export function boardRows<T extends BoardLaunch>(
    key: LaunchBoardKey,
    launches: T[],
): RankedLaunch<T>[] | WinnerWeek<T>[] | T[];
export function boardRows<T extends BoardLaunch>(
    key: LaunchBoardKey,
    launches: T[],
): RankedLaunch<T>[] | WinnerWeek<T>[] | T[] {
    switch (key) {
        case 'today':
            return todayRows(launches);
        case 'week':
            return weekRows(launches);
        case 'month':
            return monthRows(launches);
        case 'rising':
            return risingRows(launches);
        case 'upcoming':
            return upcomingRows(launches);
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
export function boardCounts<T extends BoardLaunch>(launches: T[]): Record<LaunchBoardKey, number> {
    return {
        today: boardRows('today', launches).length,
        week: boardRows('week', launches).length,
        month: boardRows('month', launches).length,
        rising: boardRows('rising', launches).length,
        upcoming: boardRows('upcoming', launches).length,
        winners: boardRows('winners', launches).length,
    };
}

/**
 * The this-week board's header window: the newest live launch's day and the seven
 * days before it. Exported so the page can print the ISO week and range without
 * keeping a private copy of the board's clock.
 */
export function weekBounds<T extends BoardLaunch>(launches: T[]): { today: string; weekAgo: Date } {
    return launchDayBounds(launches);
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
 * One archived ISO week's board (GOAL-15): its live launches ordered exactly as
 * `weeklyWinners` orders a week — backing velocity desc, then votes desc, then
 * slug asc — anchored on the newest publishedAt overall, weeklyWinners' own
 * default, so archive #1 is the launch that won the week. Unknown week → [].
 */
export function archivedWeekBoard<T extends BoardLaunch>(launches: T[], week: string): T[] {
    const anchor = newestTime(launches);
    return liveOnly(launches)
        .filter((launch) => weekKey(launch.publishedAt) === week)
        .sort((a, b) => {
            const byVelocity = launchEventVelocity(b, anchor) - launchEventVelocity(a, anchor);
            if (byVelocity !== 0) return byVelocity;
            if (a.votes !== b.votes) return b.votes - a.votes;
            return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
        });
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
