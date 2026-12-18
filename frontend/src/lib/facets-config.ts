import { facetTerms, sitesForFacet, type FacetSite, type SiteFacetKey } from './facet-terms';
import { sitesForStack, stackTerms, type StackSite, type TaxonomyTerm } from './stack-terms';
import { slugify } from './slug';

export type FacetKey = 'categories' | 'intent' | 'industries' | 'styles' | 'stack' | 'topics';

export interface FacetMeta {
    base: FacetKey;
    eyebrow: string;
    parentLabel: string;
    parentHref: string;
    heading: (value: string) => string;
    pageTitle: (value: string) => string;
    description: (value: string) => string;
    crumb: (value: string) => string;
    emptyTitle: (value: string) => string;
}

export interface FacetPath<T> {
    params: { slug: string };
    props: {
        value: string;
        sites: T[];
        description?: string;
    };
}

export interface FacetTopic {
    slug: string;
    name: string;
    description: string;
}

export interface TopicSite {
    category: string;
}

/**
 * Pure metadata formatters for every taxonomy route (`/categories`, `/intent`, `/industries`,
 * `/styles`, `/stack`, `/topics`). Kept Astro-free so tests can verify copy and rules directly.
 */
export const FACET_CONFIGS: Record<FacetKey, FacetMeta> = {
    categories: {
        base: 'categories',
        eyebrow: 'Category',
        parentLabel: 'Discover',
        parentHref: '/discover',
        heading: (v) => `${v} websites`,
        pageTitle: (v) => `${v} websites worth exploring | WhyKnot`,
        description: (v) =>
            `Exceptional ${v.toLowerCase()} websites, tools, and digital experiences: curated and scored by WhyKnot.`,
        crumb: (v) => v,
        emptyTitle: (v) => `No ${v.toLowerCase()} sites yet`,
    },
    intent: {
        base: 'intent',
        eyebrow: 'Intent',
        parentLabel: 'Discover',
        parentHref: '/discover',
        heading: (v) => `Websites for ${v}`,
        pageTitle: (v) => `Websites for ${v} | WhyKnot`,
        description: (v) => `Exceptional websites picked for one intent: ${v}. Curated and scored by WhyKnot.`,
        crumb: (v) => `Intent: ${v}`,
        emptyTitle: () => 'Nothing here yet',
    },
    industries: {
        base: 'industries',
        eyebrow: 'Industry',
        parentLabel: 'Discover',
        parentHref: '/discover',
        heading: (v) => `${v} websites`,
        pageTitle: (v) => `${v} industry websites | WhyKnot`,
        description: (v) => `Exceptional websites in ${v}: curated and scored by WhyKnot.`,
        crumb: (v) => `Industry: ${v}`,
        emptyTitle: () => 'Nothing here yet',
    },
    styles: {
        base: 'styles',
        eyebrow: 'Visual style',
        parentLabel: 'Discover',
        parentHref: '/discover',
        heading: (v) => `${v} design`,
        pageTitle: (v) => `${v} style websites | WhyKnot`,
        description: (v) => `Websites with exceptional ${v.toLowerCase()} design: curated and scored by WhyKnot.`,
        crumb: (v) => `Style: ${v}`,
        emptyTitle: () => 'Nothing here yet',
    },
    stack: {
        base: 'stack',
        eyebrow: 'Technology',
        parentLabel: 'Discover',
        parentHref: '/discover',
        heading: (v) => `Built with ${v}`,
        pageTitle: (v) => `Websites built with ${v} | WhyKnot`,
        description: (v) =>
            `Exceptional websites detected running ${v}: curated and scored by WhyKnot. Stack detection is heuristic; confidence is shown per profile.`,
        crumb: (v) => `Stack: ${v}`,
        emptyTitle: () => 'Nothing here yet',
    },
    topics: {
        base: 'topics',
        eyebrow: 'Topic',
        parentLabel: 'Topics',
        parentHref: '/topics',
        heading: (v) => v,
        pageTitle: (v) => `${v} | WhyKnot`,
        description: () => '',
        crumb: (v) => v,
        emptyTitle: () => 'Nothing here yet',
    },
};

export function buildFacetPaths<T extends FacetSite>(sites: readonly T[], key: SiteFacetKey): FacetPath<T>[] {
    return facetTerms(sites, key).map((term: TaxonomyTerm) => ({
        params: { slug: term.slug },
        props: { value: term.value, sites: sitesForFacet(sites, key, term.slug) },
    }));
}

export function buildStackFacetPaths<T extends StackSite>(sites: readonly T[]): FacetPath<T>[] {
    return stackTerms(sites).map((term: TaxonomyTerm) => ({
        params: { slug: term.slug },
        props: { value: term.value, sites: sitesForStack(sites, term.slug) },
    }));
}

export function buildTopicFacetPaths<T extends TopicSite>(
    topics: readonly FacetTopic[],
    sites: readonly T[],
): FacetPath<T>[] {
    return topics.map((topic) => ({
        params: { slug: topic.slug },
        props: {
            value: topic.name,
            sites: sites.filter((site) => slugify(site.category) === topic.slug),
            description: topic.description,
        },
    }));
}
