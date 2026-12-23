/* launch-badge — the one badge mapping for a launch unit.
 *
 * Both board languages read it: LaunchCard (week, month, rising, upcoming) and
 * LaunchRow (the ranked Today board, Jay's pick 5 Dec 2026). Keeping it here
 * means a Sponsored row can never wear a merit colour on one board and not the
 * other, and a new badge state is added once.
 *
 * 'New' is windowed (AUDIT-1213 M3): it shows only for a launch published in
 * the current ISO week — Monday 00:00 UTC inclusive to now, the same calendar
 * week the Week board counts (launch-boards.ts CLOCKS.week) and weekly winners
 * are crowned by. A past week's winner, or a spring archive row, keeps every
 * other badge it earned but never reads 'New' once its week has rolled.
 * Missing or invalid dates are never fresh: no date evidence, no badge.
 */

import { isoWeekBounds } from './launch-events';

export type LaunchBadge = 'New' | 'Screened' | 'Verified' | "Editor's Pick" | 'Sponsored';

export interface LaunchCardData {
    slug: string;
    name: string;
    tagline: string;
    maker: string;
    votes: number;
    comments: number;
    badge: LaunchBadge | null;
    publishedAt: Date;
    sponsored?: boolean;
    status?: 'scheduled' | 'live' | 'archived';
    scheduledAt?: Date | string;
}

/** True when `publishedAt` falls in the current ISO week: [Monday 00:00 UTC, now]. */
export function isNewBadgeFresh(
    publishedAt: Date | string | number | null | undefined,
    now: Date | number = new Date(),
): boolean {
    if (publishedAt === null || publishedAt === undefined) return false;
    const published = publishedAt instanceof Date ? publishedAt.valueOf() : new Date(publishedAt).valueOf();
    const nowMs = now instanceof Date ? now.valueOf() : now;
    if (!Number.isFinite(published) || !Number.isFinite(nowMs)) return false;
    const monday = isoWeekBounds(nowMs).monday.valueOf();
    return published >= monday && published <= nowMs;
}

export function badgeVariant(badge: LaunchBadge): string {
    if (badge === "Editor's Pick") return 'pick';
    if (badge === 'Verified') return 'success';
    if (badge === 'Screened') return 'info';
    return '';
}

/** Sponsored outranks an editorial badge on screen; it is never a merit colour. */
export function shownBadgeFor(
    launch: Pick<LaunchCardData, 'badge' | 'sponsored' | 'publishedAt'>,
    now: Date | number = new Date(),
): LaunchBadge | null {
    if (launch.sponsored) return 'Sponsored';
    if (launch.badge === 'New' && !isNewBadgeFresh(launch.publishedAt, now)) return null;
    return launch.badge;
}
