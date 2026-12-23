import type { SitemapEntry } from './sitemap-pages';
import { escapeXml } from './xml';

/**
 * Pure XML serializer and Response builder for `/sitemap.xml`.
 * Kept Astro-free so tests can verify XML escaping and headers directly.
 */
export function buildSitemapXml(pages: readonly SitemapEntry[], origin: string): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${pages
    .map(
        (page) => ` <url>
  <loc>${escapeXml(`${origin}${page.url}`)}</loc>${page.lastmod ? `\n  <lastmod>${escapeXml(page.lastmod)}</lastmod>` : ''}
  <changefreq>${escapeXml(page.changefreq)}</changefreq>
  <priority>${escapeXml(page.priority)}</priority>
  </url>`,
    )
    .join('\n')}
</urlset>`;
}

export function buildSitemapResponse(pages: readonly SitemapEntry[], origin: string): Response {
    return new Response(buildSitemapXml(pages, origin), {
        status: 200,
        headers: {
            'Content-Type': 'application/xml; charset=utf-8',
            'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
        },
    });
}
