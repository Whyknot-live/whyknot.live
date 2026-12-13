// XML sitemap: static pages plus every content-driven public URL.
// /search is intentionally excluded (noindex). Filter/sort states create no URLs.
//
// The page list itself lives in `frontend/src/lib/sitemap-pages.ts`, so it can be tested without
// Astro and always reads the same accessors the pages build from.
import { getFlatSites, getFlatCollections, getFlatTopics, getFlatLaunches, getFlatMakers, getNewsletterIssues, facetTerms, stackTerms } from '../lib/content';
import { buildSitemapPages, renderSitemapXml } from '../lib/sitemap-pages';
import { alternativesPageSubjects } from '../lib/alternatives-page';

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
        sites,
        categories: facetTerms(sites, 'category'),
        industries: facetTerms(sites, 'industry'),
        intents: facetTerms(sites, 'intent'),
        styles: facetTerms(sites, 'style'),
        stacks: stackTerms(sites),
        collections,
        topics,
        launches,
        makers,
        issues,
        alternatives: alternativesPageSubjects(sites),
    });

    const sitemapXml = renderSitemapXml(origin, pages);

    return new Response(sitemapXml, {
        status: 200,
        headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
        },
    });
}
