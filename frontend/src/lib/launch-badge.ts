/* launch-badge — the one badge mapping for a launch unit.
 *
 * Both board languages read it: LaunchCard (week, month, rising, upcoming) and
 * LaunchRow (the ranked Today board, Jay's pick 5 Dec 2026). Keeping it here
 * means a Sponsored row can never wear a merit colour on one board and not the
 * other, and a new badge state is added once.
 */

export type LaunchBadge = 'New' | 'Screened' | 'Verified' | "Editor's Pick" | 'Sponsored';

export interface LaunchCardData {
    slug: string;
    name: string;
    tagline: string;
    maker: string;
    votes: number;
    comments: number;
    rank: number;
    badge: LaunchBadge;
    publishedAt: Date;
    sponsored?: boolean;
    status?: 'scheduled' | 'live' | 'archived';
    scheduledAt?: Date | string;
}

export function badgeVariant(badge: LaunchBadge): string {
    if (badge === "Editor's Pick") return 'pick';
    if (badge === 'Verified') return 'success';
    if (badge === 'Screened') return 'info';
    return '';
}

/** Sponsored outranks an editorial badge on screen; it is never a merit colour. */
export function shownBadgeFor(launch: Pick<LaunchCardData, 'badge' | 'sponsored'>): LaunchBadge {
    return launch.sponsored ? 'Sponsored' : launch.badge;
}
