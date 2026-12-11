/**
 * launch-events — pure helpers for the P1 launch-events slice.
 *
 * No Astro, no DOM, no I/O. Safe to import from .astro pages and to duplicate
 * into `backend/src/utils/launch-events.ts` (kept in sync for `bun test`
 * coverage — frontend has no test runner).
 */

import { backingVelocity, rankedBoard, type VotesBySource } from './ranking';

export type DateLike = Date | string | number;

export interface UpcomingInput {
    publishedAt: DateLike;
    scheduledAt?: DateLike | null;
}

export interface ScoredLaunchInput {
    slug: string;
    publishedAt: DateLike;
    votes: number;
    comments: number;
    votesBySource?: VotesBySource | null;
    status?: string | null;
}

export interface ReplyableComment {
    makerReplyAt?: DateLike | null;
}

export interface CountdownParts {
    days: number;
    hours: number;
    mins: number;
    secs: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MIN_MS = 60 * 1000;
const SEC_MS = 1000;
const WINDOW_30D_MS = 30 * DAY_MS;

/** Coerce Date|string|number to epoch ms. */
export function toTime(value: DateLike): number {
    if (value instanceof Date) return value.valueOf();
    if (typeof value === 'number') return value;
    return new Date(value).valueOf();
}

/** A launch is upcoming when its scheduled moment is after `now`. Falls back
 *  to publishedAt until the scheduledAt field ships in the schema. */
export function isUpcoming(launch: UpcomingInput, now: DateLike): boolean {
    const scheduled = launch.scheduledAt ?? launch.publishedAt;
    return toTime(scheduled) > toTime(now);
}

/** True when a launch has not opened yet (status 'scheduled'). Scheduled
 *  entries carry a future publishedAt and must never anchor or appear on the
 *  Today/Week/Month boards or the homepage rail. */
export function isScheduled(launch: { status?: string | null }): boolean {
    return launch.status === 'scheduled';
}

/** Live-only view of a launch list: scheduled entries dropped, order kept. */
export function liveOnly<T extends { status?: string | null }>(launches: T[]): T[] {
    return launches.filter((launch) => !isScheduled(launch));
}

/** Newest LIVE publish date anchors "today" and the week window for the day
 *  boards. Scheduled entries are excluded from the anchor: one future slotDate
 *  must never move the board's "today" and hide every real launch. */
export function launchDayBounds<T extends { publishedAt: DateLike; status?: string | null }>(
    launches: T[],
): { today: string; weekAgo: Date } {
    const latest = liveOnly(launches).reduce(
        (max, launch) => Math.max(max, toTime(launch.publishedAt)),
        0,
    );
    const today = new Date(latest).toISOString().slice(0, 10);
    return { today, weekAgo: new Date(latest - 7 * 24 * 60 * 60 * 1000) };
}

/** True when publishedAt is within the trailing 30-day rolling window
 *  (inclusive, past only — future/scheduled launches are excluded). */
export function isIn30dWindow(publishedAt: DateLike, now: DateLike): boolean {
    const diff = toTime(now) - toTime(publishedAt);
    return diff >= 0 && diff <= WINDOW_30D_MS;
}

/**
 * Best-ranked launches of the last `days` days, already-sorted input.
 * Empty when nothing is recent — callers fall back to the full list so a
 * quiet week never empties the rail (owner decision 2026-10-08).
 */
export function rankedRecent<T extends { publishedAt: DateLike }>(
    launches: readonly T[],
    days = 7,
    now: DateLike = new Date(),
): T[] {
    const cutoff = toTime(now) - days * 24 * 60 * 60 * 1000;
    return launches.filter((launch) => toTime(launch.publishedAt) >= cutoff);
}

/** Split the time remaining until scheduledAt into day/hour/min/sec parts.
 *  Past dates clamp to zeros — never negative. */
export function countdownParts(scheduledAt: DateLike, now: DateLike): CountdownParts {
    const diff = toTime(scheduledAt) - toTime(now);
    if (!Number.isFinite(diff) || diff <= 0) {
        return { days: 0, hours: 0, mins: 0, secs: 0 };
    }
    const days = Math.floor(diff / DAY_MS);
    const hours = Math.floor((diff % DAY_MS) / HOUR_MS);
    const mins = Math.floor((diff % HOUR_MS) / MIN_MS);
    const secs = Math.floor((diff % MIN_MS) / SEC_MS);
    return { days, hours, mins, secs };
}

/**
 * The days a rolling board covers, in one line: `29 Nov - 5 Dec`.
 *
 * The week board is a trailing seven days, not a calendar week, so the honest
 * header is the range itself (Jay's pick, 5 Dec 2026: the week key and the range
 * live in the H1 area, and the sentence that repeated them underneath is gone).
 * Both ends are read in UTC, so a page rendered in any timezone shows the board
 * it actually counted.
 */
export function formatDayRange(from: DateLike, to: DateLike): string {
    const day = (value: DateLike) =>
        new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(
            new Date(toTime(value)),
        );
    return `${day(from)} \u2013 ${day(to)}`;
}

/** ISO week key `YYYY-Www` (Monday-first, Thursday rule, UTC). */
export function weekKey(date: DateLike): string {
    const time = toTime(date);
    const src = new Date(time);
    // Work date in UTC day precision.
    const d = new Date(Date.UTC(src.getUTCFullYear(), src.getUTCMonth(), src.getUTCDate()));
    const dayNum = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
    d.setUTCDate(d.getUTCDate() - dayNum + 3); // shift to Thursday
    const isoYear = d.getUTCFullYear();
    const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
    const firstDayNum = (firstThursday.getUTCDay() + 6) % 7;
    firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNum + 3);
    const weekNo = 1 + Math.round((d.valueOf() - firstThursday.valueOf()) / (7 * DAY_MS));
    return `${isoYear}-W${String(weekNo).padStart(2, '0')}`;
}

/** Backing velocity: weighted votes plus triple-weighted discussion, per day live.
 *  The weights and the formula live in `lib/ranking.ts`; this only coerces the clock, so a
 *  winner here cannot disagree with the board it is drawn from. */
export function launchEventVelocity(
    launch: Pick<ScoredLaunchInput, 'publishedAt' | 'votes' | 'comments' | 'votesBySource'>,
    now: DateLike,
): number {
    return backingVelocity(
        {
            votes: launch.votes,
            comments: launch.comments,
            votesBySource: launch.votesBySource ?? null,
            publishedAt: new Date(toTime(launch.publishedAt)),
        },
        toTime(now),
    );
}

/** Top-1 LIVE launch per ISO week by backing velocity — the same live set and
 *  newest-live anchor `launchWeekContext` ranks over, so the winner crowned
 *  here is the launch whose page facts say "Week rank #1" (B1, 2026-12-11:
 *  scheduled rows used to win weeks they had not launched in). When `now` is
 *  omitted the newest LIVE publishedAt anchors the clock, mirroring
 *  `launchDayBounds`, so results are deterministic in SSG and tests regardless
 *  of wall-clock time. Ties break by votes, then slug. */
export function weeklyWinners<T extends ScoredLaunchInput>(launches: T[], now?: DateLike): Map<string, T> {
    const live = liveOnly(launches);
    const anchor: number =
        now !== undefined
            ? toTime(now)
            : live.reduce((max, launch) => Math.max(max, toTime(launch.publishedAt)), 0);
    const groups = new Map<string, T[]>();
    for (const launch of live) {
        const key = weekKey(launch.publishedAt);
        const group = groups.get(key);
        if (group) group.push(launch);
        else groups.set(key, [launch]);
    }
    const winners = new Map<string, T>();
    const keys = [...groups.keys()].sort();
    for (const key of keys) {
        const group = groups.get(key) ?? [];
        let best: T | undefined;
        let bestScore = -Infinity;
        for (const launch of group) {
            const score = launchEventVelocity(launch, anchor);
            if (
                best === undefined ||
                score > bestScore ||
                (score === bestScore &&
                    (launch.votes > best.votes ||
                        (launch.votes === best.votes && launch.slug < best.slug)))
            ) {
                best = launch;
                bestScore = score;
            }
        }
        if (best) winners.set(key, best);
    }
    return winners;
}

/** The Monday–Sunday UTC bounds of the ISO week containing `date`, with its key. */
export function isoWeekBounds(date: DateLike): { key: string; monday: Date; sunday: Date } {
    const time = toTime(date);
    const src = new Date(time);
    const monday = new Date(Date.UTC(src.getUTCFullYear(), src.getUTCMonth(), src.getUTCDate()));
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const sunday = new Date(monday.valueOf() + 6 * DAY_MS);
    return { key: weekKey(time), monday, sunday };
}

export interface LaunchWeekContext<T> {
    key: string;
    monday: Date;
    sunday: Date;
    /** Position among the week's live launches by backing velocity. Absent for a scheduled subject: its week has not run. */
    rank?: number;
    /** Live launches in the subject's ISO week, subject included when live. */
    total: number;
    /** Same-week live siblings, best first, self excluded, capped at `count`. */
    siblings: T[];
}

/**
 * One launch's week facts, derived from the launch list the page already has.
 *
 * Grouping is the ISO calendar week (`weekKey`) — the same grouping
 * `weeklyWinners` archives — even though the board window is a trailing
 * seven days ending on the newest launch. Rank order is `rankedBoard`
 * (backing velocity) at the newest live `publishedAt` — the `weeklyWinners`
 * anchor since the B1 fix (2026-12-11), which filters to live rows the same
 * way — so a build never changes a past week's rank by being run later, and
 * the rank-1 launch here is the winner the archive crowns. Velocity ties
 * break by votes descending, then slug ascending (locally, after
 * `rankedBoard`, whose own board callers keep their input order) — the same
 * tie-break `weeklyWinners` uses. Scheduled entries are not live: they
 * count toward no total, take no rank, and never appear as siblings.
 */
export function launchWeekContext<T extends ScoredLaunchInput & { status?: string | null }>(
    launches: readonly T[],
    subject: T,
    count = 3,
): LaunchWeekContext<T> {
    const { key, monday, sunday } = isoWeekBounds(subject.publishedAt);
    const live = liveOnly([...launches]);
    const anchor = live.reduce((max, launch) => Math.max(max, toTime(launch.publishedAt)), 0);
    const weekLive = live.filter((launch) => weekKey(launch.publishedAt) === key);
    const ranked = rankedBoard(
        weekLive.map((launch) => ({ ...launch, publishedAt: new Date(toTime(launch.publishedAt)) })),
        anchor,
    )
        // m2/N1 tie-break, local to this builder: equal velocity orders by
        // votes descending, then slug ascending — the weeklyWinners order —
        // so input order can never flip a rank (rankedBoard's bare velocity
        // sort is deliberately left alone for its board callers).
        .map((row) => ({ launch: row.launch, velocity: launchEventVelocity(row.launch, anchor) }))
        .sort(
            (a, b) =>
                b.velocity - a.velocity ||
                b.launch.votes - a.launch.votes ||
                (a.launch.slug < b.launch.slug ? -1 : a.launch.slug > b.launch.slug ? 1 : 0),
        );
    const ownIndex = ranked.findIndex((row) => row.launch.slug === subject.slug);
    const rankedLive = ranked.map((row) => weekLive.find((launch) => launch.slug === row.launch.slug)!);
    return {
        key,
        monday,
        sunday,
        rank: ownIndex >= 0 ? ownIndex + 1 : undefined,
        total: weekLive.length,
        siblings: rankedLive.filter((launch) => launch.slug !== subject.slug).slice(0, Math.max(0, count)),
    };
}

/** Reply-norm nudge: how many comments still wait for a maker reply. */
export function unansweredCount(comments: ReplyableComment[]): number {
    let count = 0;
    for (const comment of comments) {
        if (!comment.makerReplyAt) count += 1;
    }
    return count;
}
