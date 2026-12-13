import { getFlatSites } from '../lib/content';

const escapeXml = (value: string) =>
    value.replace(
        /[<>&"']/g,
        (character) =>
            ({
                '<': '&lt;',
                '>': '&gt;',
                '&': '&amp;',
                '"': '&quot;',
                "'": '&apos;',
            })[character] ?? character,
    );

export async function GET({ site }: { site?: URL }) {
    const origin = site?.origin ?? 'https://www.whyknot.live';
    const sites = [...(await getFlatSites())].sort((a, b) => b.publishedAt.valueOf() - a.publishedAt.valueOf());
    const items = sites
        .map((entry) => {
            const link = escapeXml(new URL(`/sites/${entry.slug}/`, origin).href);
            return `<item><title>${escapeXml(entry.name)}</title><link>${link}</link><guid isPermaLink="true">${link}</guid><description>${escapeXml(entry.tagline)}</description><pubDate>${entry.publishedAt.toUTCString()}</pubDate></item>`;
        })
        .join('\n');
    return new Response(
        `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel>
<title>WhyKnot discoveries</title><link>${escapeXml(origin)}</link>
<description>New sites admitted to the WhyKnot library after review.</description><language>en</language>
<atom:link href="${escapeXml(origin)}/rss.xml" rel="self" type="application/rss+xml" />
${items}</channel></rss>`,
        { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' } },
    );
}
