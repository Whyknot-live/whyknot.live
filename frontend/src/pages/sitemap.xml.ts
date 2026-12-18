// XML sitemap: static pages plus every content-driven public URL.
// /search is intentionally excluded (noindex). Filter/sort states create no URLs.
//
// The page list itself lives in `frontend/src/lib/sitemap-pages.ts`, so it can be tested without
// Astro and always reads the same accessors the pages build from.
import {
    getFlatSites,
    getFlatCollections,
    getFlatTopics,
    getFlatLaunches,
    getFlatMakers,
    getNewsletterIssues,
    facetTerms,
    stackTerms,
} from '../lib/content';
import { buildSitemapPages } from '../lib/sitemap-pages';
import { buildSitemapResponse } from '../lib/sitemap-xml';
import { alternativesPageSubjects } from '../lib/alternatives-page';

const today = new Date().toISOString().slice(0, 10);

export async function GET({ site }: { site?: URL }) {
    const origin = site?.origin || (import.meta.env.SITE as string) || 'https://www.whyknot.live';
    const [sites, collections, topics, launches, makers, issues] = await Promise.all([
        getFlatSites(),
        getFlatCollections(),
        getFlatTopics(),
        getFlatLaunches(),
        getFlatMakers(),
        getNewsletterIssues(),
    ]);

    const pages = buildSitemapPages({
        today,
        sites,
        categories: facetTerms(sites, 'category'),
        stacks: stackTerms(sites),
        collections,
        topics,
        launches,
        makers,
        issues,
        alternatives: alternativesPageSubjects(sites),
        industries: facetTerms(sites, 'industry'),
        intents: facetTerms(sites, 'intent'),
        styles: facetTerms(sites, 'style'),
    });

    return buildSitemapResponse(pages, origin);
}
