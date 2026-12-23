import { escapeXml } from './xml';

export interface RssSite {
    slug: string;
    name: string;
    tagline: string;
    publishedAt: Date;
}

const DEFAULT_ORIGIN = 'https://www.whyknot.live';

/**
 * Pure RSS 2.0 serializer and Response builder for `/rss.xml`.
 * Sorts newest first without mutating the caller's list and escapes XML entities via `escapeXml`.
 */
export function buildRssXml(sites: readonly RssSite[], origin = DEFAULT_ORIGIN): string {
    const ordered = [...sites].sort((a, b) => b.publishedAt.valueOf() - a.publishedAt.valueOf());
    const items = ordered
        .map((entry) => {
            const link = escapeXml(new URL(`/sites/${entry.slug}/`, origin).href);
            return `<item><title>${escapeXml(entry.name)}</title><link>${link}</link><guid isPermaLink="true">${link}</guid><description>${escapeXml(entry.tagline)}</description><pubDate>${entry.publishedAt.toUTCString()}</pubDate></item>`;
        })
        .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>WhyKnot discoveries</title><link>${escapeXml(origin)}</link>
<description>New sites admitted to the WhyKnot library after review.</description><language>en</language>
<atom:link href="${escapeXml(origin)}/rss.xml" rel="self" type="application/rss+xml" />
${items}</channel></rss>`;
}

export function buildRssResponse(sites: readonly RssSite[], origin = DEFAULT_ORIGIN): Response {
    return new Response(buildRssXml(sites, origin), {
        headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' },
    });
}
