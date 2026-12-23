/* A page that asks search engines not to index it must not be listed in the
   sitemap either. The built page is the single source of truth, so a list page
   comes back by itself on the first build after it has entries. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NOINDEX = /<meta[^>]+name=["']?robots["']?[^>]+content=["'][^"']*noindex/i;

export function pruneSitemap(dist: string): void {
    const file = join(dist, 'sitemap.xml');
    const xml = readFileSync(file, 'utf8');
    const kept = xml.replace(/\s*<url>\s*<loc>([^<]*)<\/loc>[\s\S]*?<\/url>/g, (entry, loc) => {
        const page = join(dist, decodeURIComponent(new URL(loc).pathname), 'index.html');
        return existsSync(page) && NOINDEX.test(readFileSync(page, 'utf8')) ? '' : entry;
    });
    writeFileSync(file, kept);
}

export default function sitemapPrune() {
    return {
        name: 'sitemap-prune',
        hooks: { 'astro:build:done': ({ dir }: { dir: URL }) => pruneSitemap(fileURLToPath(dir)) },
    };
}
