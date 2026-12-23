/* Facet registry — one config drives every taxonomy route
   (/categories, /intent, /industries, /styles, /stack, /topics).
   Route files stay thin wrappers so URLs never churn; pure metadata and path
   builders live in ./facets-config.ts so tests can run them without Astro. */
import {
    getFlatSites,
    getFlatTopics,
    type FlatSite,
    type SiteFacetKey,
} from './content';
import {
    FACET_CONFIGS,
    buildFacetPaths,
    buildStackFacetPaths,
    buildTopicFacetPaths,
    type FacetKey,
    type FacetMeta,
} from './facets-config';

export interface FacetPageProps {
    value: string;
    sites: FlatSite[];
    description?: string;
}

export interface FacetDef extends FacetMeta {
    paths: () => Promise<{ params: { slug: string }; props: FacetPageProps }[]>;
}

async function facetPaths(
    key: SiteFacetKey,
): Promise<{ params: { slug: string }; props: FacetPageProps }[]> {
    return buildFacetPaths(await getFlatSites(), key);
}

export const FACETS: Record<FacetKey, FacetDef> = {
    categories: {
        ...FACET_CONFIGS.categories,
        paths: () => facetPaths('category'),
    },
    intent: {
        ...FACET_CONFIGS.intent,
        paths: () => facetPaths('intent'),
    },
    industries: {
        ...FACET_CONFIGS.industries,
        paths: () => facetPaths('industry'),
    },
    styles: {
        ...FACET_CONFIGS.styles,
        paths: () => facetPaths('style'),
    },
    stack: {
        ...FACET_CONFIGS.stack,
        paths: async () => buildStackFacetPaths(await getFlatSites()),
    },
    topics: {
        ...FACET_CONFIGS.topics,
        paths: async () => {
            const [topics, sites] = await Promise.all([getFlatTopics(), getFlatSites()]);
            return buildTopicFacetPaths(topics, sites);
        },
    },
};
