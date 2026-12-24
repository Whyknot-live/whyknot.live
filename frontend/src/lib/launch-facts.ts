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
import { utcMoment } from './vote-rules';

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

/** Week and maker facts, present only when the page derived them from real data. */
export interface LaunchFactContext {
    /** ISO week key, e.g. `2026-W48`. */
    weekKey?: string;
    /** The week's Monday–Sunday span in words, e.g. `23 Nov – 29 Nov`. */
    weekRange?: string;
    /** Votes rank among the week's live launches. Absent until the week runs. */
    weekRank?: number;
    /** Live launches in that week; the denominator of `weekRank`. */
    weekTotal?: number;
    makerName?: string;
    /** Set only when the maker's profile resolved, so the link target exists. */
    makerHref?: string;
}

export function launchFacts(
    launch: Pick<FlatLaunch, 'votes' | 'comments' | 'publishedAt'> & { submittedAt?: Date | null },
    site: Pick<FlatSite, 'slug' | 'category' | 'score'> | undefined,
    formatDate: (value: Date | string) => string,
    context: LaunchFactContext = {},
): FactRow[] {
    const rows: FactRow[] = [{ label: 'Launched', value: formatDate(launch.publishedAt) }];
    // To the minute, because the earlier one wins a tie.
    if (launch.submittedAt) rows.push({ label: 'Submitted', value: utcMoment(launch.submittedAt) });

    if (context.weekKey) {
        rows.push({
            label: 'Week',
            value: context.weekRange ? `${context.weekKey} · ${context.weekRange}` : context.weekKey,
        });
    }
    if (context.weekRank !== undefined && context.weekTotal !== undefined && context.weekTotal > 0) {
        rows.push({ label: 'Week rank', value: `#${context.weekRank} of ${context.weekTotal}` });
    }

    rows.push(
        { label: 'Votes', value: launch.votes.toLocaleString('en-US') },
        {
            label: 'Discussion',
            value: launch.comments === 0 ? 'No comments yet' : plural(launch.comments, 'comment', 'comments'),
        },
    );

    if (context.makerName) {
        rows.push({ label: 'Maker', value: context.makerName, ...(context.makerHref ? { href: context.makerHref } : {}) });
    }

    if (site) {
        rows.push({ label: 'Category', value: site.category, href: `/sites/${site.slug}/` });
        rows.push({ label: 'WhyKnot score', value: `${site.score}/100`, href: `/sites/${site.slug}/` });
    }

    return rows;
}

/** A launch shows its story section only when the maker has written one. */
export function hasStory(launch: Pick<FlatLaunch, 'makerStory'> | Record<string, unknown>): boolean {
    const story = (launch as { makerStory?: unknown }).makerStory;
    return typeof story === 'string' && story.trim().length > 0;
}
