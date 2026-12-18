import { slugify } from './slug';
import type { TaxonomyTerm } from './stack-terms';

export type { TaxonomyTerm };

/**
 * Single-value taxonomy facets and membership rules, moved out of `content.ts` so tests can
 * reach them without importing `astro:content` (mirroring `stack-terms.ts`).
 */
export type SiteFacetKey = 'category' | 'intent' | 'industry' | 'style';

/** Minimal site shape read by facet aggregation; `FlatSite` satisfies this. */
export interface FacetSite {
    category?: string;
    intent?: string;
    industry?: string;
    style?: string;
}

export function facetTerms<T extends FacetSite>(sites: readonly T[], key: SiteFacetKey): TaxonomyTerm[] {
    const counts = new Map<string, { value: string; count: number }>();
    for (const site of sites) {
        const raw = site[key];
        if (!raw) continue;
        const slug = slugify(raw);
        const current = counts.get(slug) ?? { value: raw, count: 0 };
        current.count += 1;
        counts.set(slug, current);
    }
    return [...counts.entries()]
        .map(([slug, term]) => ({ ...term, slug }))
        .sort((a, b) => a.value.localeCompare(b.value));
}

export function sitesForFacet<T extends FacetSite>(sites: readonly T[], key: SiteFacetKey, slug: string): T[] {
    return sites.filter((site) => site[key] && slugify(site[key] as string) === slug);
}
