import { slugify } from './slug';

/**
 * Alternatives, derived from what the library already knows.
 *
 * The roadmap row (docs/roadmap/features/alternatives-graph.md) asks for an alternatives block fed
 * by shared tags plus editor curation. There is no curation surface and no editor tag collection,
 * so a curated list would be an empty list wearing a feature's name. Shared stack is the honest
 * signal available today: two sites running the same tool are comparable by construction, and it is
 * exactly the relationship `/stack/<tech>` already publishes.
 *
 * This module is Astro-free on purpose: `content.ts` imports `astro:content`, which a `bun test`
 * cannot load, so the rule lives where a test can reach it.
 */

/** The fields these rules read. A `FlatSite` satisfies this structurally. */
export interface AlternativeCandidate {
    slug: string;
    name: string;
    score: number;
    category?: string | null;
    stack?: readonly string[];
}

/** One row of the block: what was compared, and why. */
export interface Alternative<T> {
    site: T;
    /** Tools this site shares with the subject, in the subject's own order. Empty when none. */
    shared: string[];
    /** True when the tie was broken by category rather than by a shared tool. */
    sameCategory: boolean;
}

/**
 * The stack page a tech is published on. One function for the URL, because the profile's link and
 * the stack page's membership have to agree; `sitesForStack` matches on the same `slugify` rule.
 */
export function stackHref(tech: string): string {
    return `/stack/${slugify(tech)}`;
}

/** Lowercased tool names, so `Next.js` and `next.js` are the same tool. */
function toolSet(stack: readonly string[] | undefined): Set<string> {
    return new Set((stack ?? []).map((tech) => slugify(tech)));
}

function sharedTools(subject: AlternativeCandidate, other: AlternativeCandidate): string[] {
    const theirs = toolSet(other.stack);
    // Keep the subject's own spelling and order: the row reads "Also built with Next.js", and the
    // subject's spelling is the one already on screen.
    return (subject.stack ?? []).filter((tech) => theirs.has(slugify(tech)));
}

/**
 * Peers worth comparing, best first.
 *
 * Order: most shared tools, then same category, then higher score, then slug, so two renders of the
 * same library never disagree. `count` is a cap and never a promise: a library with one site
 * returns nothing rather than the site itself.
 *
 * Deliberately not a ranking input: nothing here touches a score, and a sponsored row can never
 * outrank a peer, because this function does not read sponsorship at all (constraint C3).
 */
export function alternativeSites<T extends AlternativeCandidate>(
    sites: readonly T[],
    subject: T,
    count = 3,
): Alternative<T>[] {
    if (count <= 0) return [];
    const rows: Alternative<T>[] = [];
    for (const site of sites) {
        if (site.slug === subject.slug) continue;
        const shared = sharedTools(subject, site);
        rows.push({
            site,
            shared,
            sameCategory: Boolean(subject.category) && site.category === subject.category,
        });
    }
    rows.sort((a, b) => {
        if (b.shared.length !== a.shared.length) return b.shared.length - a.shared.length;
        if (a.sameCategory !== b.sameCategory) return a.sameCategory ? -1 : 1;
        if (b.site.score !== a.site.score) return b.site.score - a.site.score;
        return a.site.slug.localeCompare(b.site.slug);
    });
    return rows.slice(0, count);
}
