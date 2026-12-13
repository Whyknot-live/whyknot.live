import { slugify } from './slug';

/**
 * Stack terms and stack membership, moved out of `content.ts` so a test can reach them.
 *
 * `content.ts` imports `astro:content`, which `bun test` cannot load, so every rule a test has to
 * prove lives in a module that does not. These two functions are unchanged from where they were;
 * `content.ts` re-exports them, so no call site moved.
 *
 * The one slug rule is `slugify` (./slug). The profile's `/stack/<tech>` link and the stack page's
 * membership both come from it, which is what makes the two directions provably agree.
 */

export interface TaxonomyTerm {
    value: string;
    slug: string;
    count: number;
}

/** What these two rules read: a slug and the detected stack. A `FlatSite` satisfies this. */
export interface StackSite {
    slug: string;
    stack: readonly string[];
}

/** Tools published at `/stack/<slug>`, most-used first. Built from the sites, so no orphan page. */
export function stackTerms<T extends StackSite>(sites: readonly T[]): TaxonomyTerm[] {
    const counts = new Map<string, { value: string; count: number }>();
    for (const site of sites) {
        for (const tech of site.stack) {
            const slug = slugify(tech);
            const current = counts.get(slug) ?? { value: tech, count: 0 };
            current.count += 1;
            counts.set(slug, current);
        }
    }
    return [...counts.entries()]
        .map(([slug, term]) => ({ ...term, slug }))
        .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

/** The sites on `/stack/<slug>`. Compares through `slugify`, so `Next.js` and `next.js` agree. */
export function sitesForStack<T extends StackSite>(sites: readonly T[], slug: string): T[] {
    return sites.filter((site) => site.stack.some((tech) => slugify(tech) === slug));
}
