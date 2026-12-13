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

    const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pages
    .map(
        (page) => ` <url>
  <loc>${origin}${page.url}</loc>
  <lastmod>${page.lastmod}</lastmod>
  <changefreq>${page.changefreq}</changefreq>
  <priority>${page.priority}</priority>
  </url>`,
    )
    .join('\n')}
</urlset>`;

    return new Response(sitemapXml, {
        status: 200,
        headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
        },
    });
}
