import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildSitemapResponse, buildSitemapXml } from './sitemap-xml';

describe('buildSitemapXml', () => {
    it('renders valid UTF-8 sitemap XML for standard entries', () => {
        const xml = buildSitemapXml(
            [{ url: '/sites/linear', lastmod: '2026-12-15', changefreq: 'weekly', priority: '0.9' }],
            'https://www.whyknot.live',
        );
        assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
        assert.ok(xml.includes('<loc>https://www.whyknot.live/sites/linear</loc>'));
        assert.ok(xml.includes('<lastmod>2026-12-15</lastmod>'));
        assert.ok(xml.includes('<changefreq>weekly</changefreq>'));
        assert.ok(xml.includes('<priority>0.9</priority>'));
    });

    it('escapes XML special characters across loc, lastmod, changefreq, and priority', () => {
        const xml = buildSitemapXml(
            [
                {
                    url: `/sites/a&b<"c">'d'`,
                    lastmod: `2026-12-15&<"'>`,
                    changefreq: `weekly&<"'>`,
                    priority: `0.9&<"'>`,
                },
            ],
            'https://www.whyknot.live?a=1&b=2',
        );
        assert.ok(
            xml.includes(
                '<loc>https://www.whyknot.live?a=1&amp;b=2/sites/a&amp;b&lt;&quot;c&quot;&gt;&apos;d&apos;</loc>',
            ),
        );
        assert.ok(xml.includes('<lastmod>2026-12-15&amp;&lt;&quot;&apos;&gt;</lastmod>'));
        assert.ok(xml.includes('<changefreq>weekly&amp;&lt;&quot;&apos;&gt;</changefreq>'));
        assert.ok(xml.includes('<priority>0.9&amp;&lt;&quot;&apos;&gt;</priority>'));
    });
});

describe('buildSitemapResponse', () => {
    it('returns 200 with XML content type and cache headers', async () => {
        const response = buildSitemapResponse(
            [{ url: '/', lastmod: '2026-12-15', changefreq: 'weekly', priority: '1.0' }],
            'https://www.whyknot.live',
        );
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('Content-Type'), 'application/xml; charset=utf-8');
        assert.equal(
            response.headers.get('Cache-Control'),
            'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
        );
        const body = await response.text();
        assert.ok(body.includes('<loc>https://www.whyknot.live/</loc>'));
    });
});

// Joined from xml.test.ts
import { escapeXml } from './xml';
describe('escapeXml', () => {
    it('escapes all five XML special characters', () => {
        assert.equal(
            escapeXml(`<tag attr="a&b" single='c'>`),
            '&lt;tag attr=&quot;a&amp;b&quot; single=&apos;c&apos;&gt;',
        );
    });

    it('returns plain text and empty strings unchanged', () => {
        assert.equal(escapeXml(''), '');
        assert.equal(escapeXml('https://www.whyknot.live/sites/linear'), 'https://www.whyknot.live/sites/linear');
    });

    it('escapes repeated occurrences throughout a string', () => {
        assert.equal(escapeXml('a & b & c < d > e'), 'a &amp; b &amp; c &lt; d &gt; e');
    });
});
