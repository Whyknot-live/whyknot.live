/**
 * launch-events — pure helpers for the P1 launch-events slice.
 *
 * No Astro, no DOM, no I/O. Safe to import from .astro pages and to duplicate
 * into `backend/src/utils/launch-events.ts` (kept in sync for `bun test`
 * coverage — frontend has no test runner).
 */

import { byVotes } from './vote-rules';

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
    submittedAt?: DateLike | null;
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

/** The winner of each finished ISO week: most votes, then the launch submitted first. A week that
 *  is still open has no winner, and neither has a week nobody voted in. */
export function weeklyWinners<T extends ScoredLaunchInput>(launches: T[], now: DateLike = new Date()): Map<string, T> {
    const currentWeek = weekKey(now);
    const winners = new Map<string, T>();
    for (const launch of liveOnly(launches).filter((entry) => entry.votes > 0).sort(byVotes)) {
        const key = weekKey(launch.publishedAt);
        if (key < currentWeek && !winners.has(key)) winners.set(key, launch);
    }
    return new Map([...winners].sort(([a], [b]) => (a < b ? -1 : 1)));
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
    /** Position among the week's live launches by votes. Absent for a scheduled subject: its week has not run. */
    rank?: number;
    /** Live launches in the subject's ISO week, subject included when live. */
    total: number;
    /** Same-week live siblings, best first, self excluded, capped at `count`. */
    siblings: T[];
}

/**
 * One launch's week facts, derived from the launch list the page already has.
 *
 * Grouped and ordered exactly as `weeklyWinners` does, so the launch ranked first here is the
 * launch that wins the week. Scheduled entries are not live: they count toward no total, take no
 * rank, and never appear as siblings.
 */
export function launchWeekContext<T extends ScoredLaunchInput & { status?: string | null }>(
    launches: readonly T[],
    subject: T,
    count = 3,
): LaunchWeekContext<T> {
    const { key, monday, sunday } = isoWeekBounds(subject.publishedAt);
    const ranked = liveOnly([...launches])
        .filter((launch) => weekKey(launch.publishedAt) === key)
        .sort(byVotes);
    const ownIndex = ranked.findIndex((launch) => launch.slug === subject.slug);
    return {
        key,
        monday,
        sunday,
        rank: ownIndex >= 0 ? ownIndex + 1 : undefined,
        total: ranked.length,
        siblings: ranked.filter((launch) => launch.slug !== subject.slug).slice(0, Math.max(0, count)),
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
