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

/** Every peer of `subject`, best first, under the one ranking rule below. */
function rankedPeers<T extends AlternativeCandidate>(sites: readonly T[], subject: T): Alternative<T>[] {
    const rows: Alternative<T>[] = [];
    for (const site of sites) {
        if (site.slug === subject.slug) continue;
        rows.push({
            site,
            shared: sharedTools(subject, site),
            sameCategory: Boolean(subject.category) && site.category === subject.category,
        });
    }
    rows.sort((a, b) => {
        if (b.shared.length !== a.shared.length) return b.shared.length - a.shared.length;
        if (a.sameCategory !== b.sameCategory) return a.sameCategory ? -1 : 1;
        return a.site.slug.localeCompare(b.site.slug);
    });
    return rows;
}

/**
 * Peers worth comparing, best first — as a SYMMETRIC displayed graph (decider ruling A).
 *
 * Edge rule: shared tools only (most shared, then same category, then slug). Score was
 * dropped from the rule entirely: popularity must not decide an edge, and symmetrising
 * with a score tiebreak would still strand reverse edges (a high-score crowd could push
 * the subject out of a peer's top 3 while the peer stayed in the subject's).
 *
 * Displayed set = the subject's own top `count` UNION every peer whose own top `count`
 * contains the subject, in the subject-perspective ranking order above. So every rendered
 * A→B edge has its B→A return edge by construction, and a guard asserts it over the
 * displayed lists. `count` seeds the union; it is no longer a hard cap (3–6 rows typical).
 * A library with one site returns nothing rather than the site itself.
 *
 * Deliberately not a ranking input: nothing here reads a score or sponsorship (constraint C3).
 */
export function alternativeSites<T extends AlternativeCandidate>(
    sites: readonly T[],
    subject: T,
    count = 3,
): Alternative<T>[] {
    if (count <= 0) return [];
    const ranked = rankedPeers(sites, subject);
    const chosen = new Map(ranked.slice(0, count).map((row) => [row.site.slug, row]));
    for (const other of sites) {
        if (other.slug === subject.slug || chosen.has(other.slug)) continue;
        const ownTop = rankedPeers(sites, other).slice(0, count);
        if (ownTop.some((row) => row.site.slug === subject.slug)) {
            const mine = ranked.find((row) => row.site.slug === other.slug);
            if (mine) chosen.set(other.slug, mine);
        }
    }
    return ranked.filter((row) => chosen.has(row.site.slug));
}
