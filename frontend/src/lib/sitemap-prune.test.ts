import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pruneSitemap } from './sitemap-prune.ts';

const origin = 'https://www.whyknot.live';
const entry = (path: string) => `  <url>\n    <loc>${origin}${path}</loc>\n  </url>`;

function build(pages: Record<string, boolean>): string {
    const dist = mkdtempSync(join(tmpdir(), 'sitemap-'));
    for (const [path, noindex] of Object.entries(pages)) {
        mkdirSync(join(dist, path), { recursive: true });
        const meta = noindex ? '<meta name="robots" content="noindex, nofollow">' : '';
        writeFileSync(join(dist, path, 'index.html'), `<head>${meta}</head>`);
    }
    const urls = Object.keys(pages).map(entry).join('\n');
    writeFileSync(join(dist, 'sitemap.xml'), `<urlset>\n${urls}\n</urlset>`);
    pruneSitemap(dist);
    return readFileSync(join(dist, 'sitemap.xml'), 'utf8');
}

test('an empty list page leaves the sitemap', () => {
    const xml = build({ '/': false, '/trending/': true, '/pricing/': false });
    assert.ok(!xml.includes(`${origin}/trending/<`));
    assert.ok(xml.includes(`<loc>${origin}/</loc>`));
    assert.ok(xml.includes(`${origin}/pricing/<`));
});

test('the same page stays once it has entries', () => {
    assert.ok(build({ '/trending/': false }).includes(`${origin}/trending/<`));
});
