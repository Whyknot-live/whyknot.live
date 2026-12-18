import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildRssResponse, buildRssXml, type RssSite } from './rss-feed';

describe('buildRssXml', () => {
    it('sorts sites newest first without mutating the input array', () => {
        const sites: RssSite[] = [
            {
                slug: 'older',
                name: 'Older Site',
                tagline: 'Published first',
                publishedAt: new Date('2026-10-01T00:00:00.000Z'),
            },
            {
                slug: 'newest',
                name: 'Newest Site',
                tagline: 'Published last',
                publishedAt: new Date('2026-12-10T12:30:00.000Z'),
            },
            {
                slug: 'middle',
                name: 'Middle Site',
                tagline: 'Published second',
                publishedAt: new Date('2026-11-15T00:00:00.000Z'),
            },
        ];
        const snapshot = sites.map((site) => site.slug);

        const xml = buildRssXml(sites, 'https://www.whyknot.live');

        assert.deepEqual(
            sites.map((site) => site.slug),
            snapshot,
            'input list must not be mutated',
        );
        const newestIdx = xml.indexOf('<title>Newest Site</title>');
        const middleIdx = xml.indexOf('<title>Middle Site</title>');
        const olderIdx = xml.indexOf('<title>Older Site</title>');
        assert.ok(newestIdx > 0 && middleIdx > newestIdx && olderIdx > middleIdx);
        assert.ok(xml.includes('<pubDate>Thu, 10 Dec 2026 12:30:00 GMT</pubDate>'));
    });

    it('escapes XML special characters in titles, descriptions, links, and origin', () => {
        const xml = buildRssXml(
            [
                {
                    slug: "a&b'c",
                    name: `AT&T <Studio> "One" 'Two'`,
                    tagline: `Fast & <clean> "web" 'craft'`,
                    publishedAt: new Date('2026-12-01T00:00:00.000Z'),
                },
            ],
            'https://example.com',
        );

        assert.ok(xml.includes('<title>AT&amp;T &lt;Studio&gt; &quot;One&quot; &apos;Two&apos;</title>'));
        assert.ok(
            xml.includes('<description>Fast &amp; &lt;clean&gt; &quot;web&quot; &apos;craft&apos;</description>'),
        );
        assert.ok(xml.includes('<link>https://example.com/sites/a&amp;b&apos;c/</link>'));
        assert.ok(xml.includes('<guid isPermaLink="true">https://example.com/sites/a&amp;b&apos;c/</guid>'));
    });

    it('uses the default origin when omitted', () => {
        const xml = buildRssXml([]);
        assert.ok(xml.includes('<link>https://www.whyknot.live</link>'));
        assert.ok(xml.includes('href="https://www.whyknot.live/rss.xml"'));
    });
});

describe('buildRssResponse', () => {
    it('returns 200 with RSS XML content type header', async () => {
        const response = buildRssResponse(
            [
                {
                    slug: 'linear',
                    name: 'Linear',
                    tagline: 'Issue tracking.',
                    publishedAt: new Date('2026-12-01T00:00:00.000Z'),
                },
            ],
            'https://www.whyknot.live',
        );
        assert.equal(response.status, 200);
        assert.equal(response.headers.get('Content-Type'), 'application/rss+xml; charset=utf-8');
        assert.ok((await response.text()).includes('<title>Linear</title>'));
    });
});
