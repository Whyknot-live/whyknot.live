import { alternativeSites, type Alternative, type AlternativeCandidate } from './alternatives';

/**
 * The `/alternatives/<slug>` pages: derived only, never curated.
 *
 * The relation is the one `alternatives.ts` already derives for the profile
 * block (shared stack, then same category, then slug), widened in
 * exactly two ways: the full list instead of the profile's top-3 slice, and
 * only peers sharing at least one tool (a zero-overlap profile fallback row is
 * not an alternative). Widening to the full list is what makes the relation
 * reciprocal: shared tools are symmetric, so if A lists B then B lists A.
 *
 * Page subjects are the indexable sites: a store scan nobody has reviewed is a
 * noindex profile (`pages/sites/[slug].astro`) and is out of the sitemap
 * (`lib/sitemap-pages.ts`), so it gets no alternatives page either. A site with
 * no derived alternative gets no page at all rather than an empty one. Rows
 * mirror the profile block (every library peer sharing a tool, scanned rows
 * included, as on the facet pages).
 *
 * Astro-free on purpose, like `alternatives.ts`, so guards can load it.
 */

/** A candidate carrying the provenance fields the indexability gate reads. */
export interface DerivedAlternativeSite extends AlternativeCandidate {
    /** `scan` rows are automated detections; checked-in rows are `editor`. */
    origin?: 'editor' | 'scan';
    reviewed?: boolean;
}

/** Pinned honest label: derived from shared tools, never an editorial claim. */
export const ALTERNATIVES_DERIVED_LABEL =
    'Derived from shared tools - closest by shared tools. Not curated or edited by hand.';

/** Pinned method note, stating the ranking rule the derived fn actually uses. */
export const ALTERNATIVES_METHOD_NOTE =
    "Derived automatically from each site's recorded stack: shared tools descending, then same category first, then slug ascending. Score never orders these edges. This is not an editorial ranking and never a sponsored placement.";

/** Mirrors `pages/sites/[slug].astro` and `lib/sitemap-pages.ts` exactly. */
export function isIndexableSite(site: DerivedAlternativeSite): boolean {
    return !(site.origin === 'scan' && site.reviewed !== true);
}

/** The one function for the URL, so page, sitemap and links cannot drift. */
export function alternativesHref(slug: string): string {
    return `/alternatives/${slug}`;
}

export function alternativesPageTitle(name: string): string {
    return `${name} alternatives, closest by shared tools | WhyKnot`;
}

export function alternativesPageDescription(name: string, count: number): string {
    const noun = count === 1 ? 'site' : 'sites';
    return `${count} ${noun} closest to ${name} by shared tools, derived from the stack each site runs in the WhyKnot library. Not curated.`;
}

/**
 * Every peer sharing at least one tool with the subject, best first, uncapped.
 * Reuses `alternativeSites` (the profile block's fn) with the library size as
 * the cap, then drops the zero-overlap fallback rows the profile shows.
 */
export function derivedAlternatives<T extends DerivedAlternativeSite>(
    sites: readonly T[],
    subject: T,
): Alternative<T>[] {
    return alternativeSites(sites, subject, sites.length).filter((row) => row.shared.length > 0);
}

/** Slugs that get a page: indexable, and at least one derived alternative. */
export function alternativesPageSubjects<T extends DerivedAlternativeSite>(sites: readonly T[]): T[] {
    return sites.filter((site) => isIndexableSite(site) && derivedAlternatives(sites, site).length > 0);
}
