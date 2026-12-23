// XML sitemap: static pages plus every content-driven public URL.
// /search is intentionally excluded (noindex). Filter/sort states create no URLs.
import { getFlatSites, getFlatCollections, getFlatTopics, getFlatLaunches, getFlatMakers, facetTerms, stackTerms } from '../lib/content';
import { weeklyWinners } from '../lib/launch-events';
import newsletterSeed from '../content/newsletter.json';

interface SitemapEntry {
    url: string;
    /** Only when the content carries a real date. */
    lastmod?: Date | string;
    changefreq: string;
    priority: string;
}

const STATIC_PAGES: SitemapEntry[] = [
    { url: '/', changefreq: 'weekly', priority: '1.0' },
    { url: '/sites/', changefreq: 'daily', priority: '0.8' },
    { url: '/discover/', changefreq: 'daily', priority: '0.9' },
    { url: '/trending/', changefreq: 'daily', priority: '0.8' },
    { url: '/rising/', changefreq: 'daily', priority: '0.8' },
    { url: '/new/', changefreq: 'daily', priority: '0.8' },
    { url: '/editors-picks/', changefreq: 'weekly', priority: '0.8' },
    { url: '/collections/', changefreq: 'weekly', priority: '0.8' },
    { url: '/topics/', changefreq: 'weekly', priority: '0.7' },
    { url: '/launches/', changefreq: 'daily', priority: '0.8' },
    { url: '/launches/week/', changefreq: 'daily', priority: '0.6' },
    { url: '/launches/rising/', changefreq: 'daily', priority: '0.6' },
    { url: '/launches/month/', changefreq: 'daily', priority: '0.6' },
    { url: '/launches/upcoming/', changefreq: 'daily', priority: '0.6' },
    { url: '/launches/winners/', changefreq: 'weekly', priority: '0.6' },
    { url: '/sponsor/', changefreq: 'monthly', priority: '0.6' },
    { url: '/newsletter/', changefreq: 'weekly', priority: '0.7' },
    { url: '/badges/', changefreq: 'monthly', priority: '0.5' },
    { url: '/maker/claim/', changefreq: 'monthly', priority: '0.6' },
    { url: '/submit/', changefreq: 'monthly', priority: '0.6' },
    { url: '/verify/', changefreq: 'monthly', priority: '0.6' },
    { url: '/verified/', changefreq: 'weekly', priority: '0.7' },
    { url: '/pricing/', changefreq: 'monthly', priority: '0.7' },
    { url: '/design-system/', changefreq: 'monthly', priority: '0.4' },
    { url: '/legal/methodology/', changefreq: 'monthly', priority: '0.6' },
    { url: '/privacy-policy/', changefreq: 'yearly', priority: '0.3' },
    { url: '/terms-of-service/', changefreq: 'yearly', priority: '0.3' },
];

export async function GET({ site }: { site?: URL }) {
    const origin = site?.origin || (import.meta.env.SITE as string) || 'https://www.whyknot.live';
    const [sites, collections, topics, launches, makers] = await Promise.all([
        getFlatSites(),
        getFlatCollections(),
        getFlatTopics(),
        getFlatLaunches(),
        getFlatMakers(),
    ]);

    const pages: SitemapEntry[] = [...STATIC_PAGES];
    for (const entry of sites) {
        pages.push({ url: `/sites/${entry.slug}/`, lastmod: entry.publishedAt, changefreq: 'weekly', priority: '0.9' });
    }
    for (const term of facetTerms(sites, 'category')) {
        pages.push({ url: `/categories/${term.slug}/`, changefreq: 'weekly', priority: '0.7' });
    }
    for (const term of stackTerms(sites)) {
        pages.push({ url: `/stack/${term.slug}/`, changefreq: 'weekly', priority: '0.6' });
    }
    for (const topic of topics) {
        pages.push({ url: `/topics/${topic.slug}/`, changefreq: 'weekly', priority: '0.6' });
    }
    for (const collection of collections) {
        pages.push({ url: `/collections/${collection.slug}/`, changefreq: 'weekly', priority: '0.7' });
    }
    for (const launch of launches) {
        pages.push({ url: `/launches/${launch.slug}/`, lastmod: launch.publishedAt, changefreq: 'weekly', priority: '0.8' });
    }
    for (const maker of makers) {
        pages.push({ url: `/maker/${maker.slug}/`, changefreq: 'weekly', priority: '0.6' });
    }
    for (const week of weeklyWinners(launches).keys()) {
        pages.push({ url: `/launches/winners/${week}/`, changefreq: 'weekly', priority: '0.5' });
    }
    for (const issue of ((newsletterSeed as { issues?: { slug: string; date?: string }[] }).issues ?? [])) {
        pages.push({ url: `/newsletter/${issue.slug}/`, lastmod: issue.date, changefreq: 'weekly', priority: '0.6' });
    }

    const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pages
    .map(
        (page) => ` <url>
  <loc>${origin}${page.url}</loc>
  ${page.lastmod ? `<lastmod>${new Date(page.lastmod).toISOString().slice(0, 10)}</lastmod>\n  ` : ''}<changefreq>${page.changefreq}</changefreq>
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
