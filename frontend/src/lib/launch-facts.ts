/**
 * The fact rows beside a launch title (Jay's screen fix, 5 Dec 2026:
 * "Move facts row beside the title on desktop, 2 columns").
 *
 * One place decides which facts exist, so the page cannot print a label with
 * nothing beside it. A launch with no audited site simply has no score row -
 * it does not get a dash, and it never gets a per-launch traffic number
 * (page views are one public total on /stats, Jay, 5 Dec 2026).
 */
import type { FlatLaunch, FlatSite } from './content';

export interface FactRow {
    label: string;
    value: string;
    /** Where the value is checked, when it has one. */
    href?: string;
}

/** `1 time` reads as a person wrote it; `1 times` reads as a template. */
export function plural(count: number, one: string, many: string): string {
    return `${count} ${count === 1 ? one : many}`;
}

export function launchFacts(
    launch: Pick<FlatLaunch, 'votes' | 'comments' | 'publishedAt'>,
    site: Pick<FlatSite, 'slug' | 'category' | 'score'> | undefined,
    formatDate: (value: Date | string) => string,
): FactRow[] {
    const rows: FactRow[] = [
        { label: 'Launched', value: formatDate(launch.publishedAt) },
        { label: 'Backed', value: plural(launch.votes, 'time', 'times') },
        {
            label: 'Discussion',
            value: launch.comments === 0 ? 'No comments yet' : plural(launch.comments, 'comment', 'comments'),
        },
    ];

    if (site) {
        rows.push({ label: 'Category', value: site.category, href: `/sites/${site.slug}` });
        rows.push({ label: 'WhyKnot score', value: `${site.score}/100`, href: `/sites/${site.slug}` });
    }

    return rows;
}

/** A launch shows its story section only when the maker has written one. */
export function hasStory(launch: Pick<FlatLaunch, 'makerStory'> | Record<string, unknown>): boolean {
    const story = (launch as { makerStory?: unknown }).makerStory;
    return typeof story === 'string' && story.trim().length > 0;
}
