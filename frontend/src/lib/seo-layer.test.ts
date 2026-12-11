/**
 * Guards for the SEO layer slice (REVERSE-ENGINEER §10 step 7, 11 Dec 2026):
 * launch-page facts completion (week + dates, rank "#N of M", maker),
 * more-from-week strip (same ISO week, live only, self excluded), on-page
 * embed snippet, launch JSON-LD/FAQ, and the /badges slug lookup.
 *
 * Fixtures go through the real pure helpers the page calls
 * (launchWeekContext, launchFacts, launchSchemaGraph, buildRankBadgeHtml);
 * page-source guards read the real .astro files, as the house guards do.
 * Every rendered number in the fixtures is input data — if a helper stops
 * deriving rank/total from it, a fixture mutation below flips the answer.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { isoWeekBounds, launchWeekContext, weekKey } from './launch-events';
import { launchFacts } from './launch-facts';
import { launchFaqPairs, launchSchemaGraph } from './launch-schema';
import { buildRankBadgeHtml, embedProfileUrl } from './embed-badges';

const formatDate = (value: Date | string) => (value instanceof Date ? value : new Date(value)).toISOString().slice(0, 10);

// 2026-W48 runs Mon 23 Nov – Sun 29 Nov 2026 (UTC). `next` anchors the clock.
const alpha = { slug: 'alpha', votes: 10, comments: 0, status: 'live', publishedAt: '2026-11-23T12:00:00Z' };
const beta = { slug: 'beta', votes: 40, comments: 2, status: 'live', publishedAt: '2026-11-25T12:00:00Z' };
const gamma = { slug: 'gamma', votes: 20, comments: 1, status: 'live', publishedAt: '2026-11-27T12:00:00Z' };
const sched = { slug: 'sched', votes: 99, comments: 9, status: 'scheduled', publishedAt: '2026-11-26T12:00:00Z' };
const next = { slug: 'next', votes: 100, comments: 0, status: 'live', publishedAt: '2026-12-01T12:00:00Z' };
const library = [alpha, beta, gamma, sched, next];

describe('isoWeekBounds', () => {
    it('returns the Monday–Sunday UTC bounds of the ISO week', () => {
        const bounds = isoWeekBounds('2026-11-27T12:00:00Z');
        assert.strictEqual(bounds.key, weekKey('2026-11-27T12:00:00Z'));
        assert.strictEqual(bounds.key, '2026-W48');
        assert.strictEqual(formatDate(bounds.monday), '2026-11-23');
        assert.strictEqual(formatDate(bounds.sunday), '2026-11-29');
    });
});

describe('launchWeekContext', () => {
    it('derives week rank and total from the same-week live launches only', () => {
        // Velocity at the newest-live anchor (2026-12-01): beta > gamma > alpha.
        const ctx = launchWeekContext(library, gamma);
        assert.strictEqual(ctx.key, '2026-W48');
        assert.strictEqual(ctx.rank, 2);
        assert.strictEqual(ctx.total, 3, 'scheduled same-week row must not count toward M');
        assert.deepStrictEqual(ctx.siblings.map((s) => s.slug), ['beta', 'alpha']);
    });

    it('never lists the subject itself or another week in the strip', () => {
        const ctx = launchWeekContext(library, beta);
        assert.ok(!ctx.siblings.some((s) => s.slug === 'beta'), 'subject must be excluded');
        assert.ok(!ctx.siblings.some((s) => s.slug === 'next'), 'next-week launch must be excluded');
        assert.ok(!ctx.siblings.some((s) => s.slug === 'sched'), 'scheduled launch must be excluded');
    });

    it('gives a scheduled subject no rank, but still the live siblings of its week', () => {
        const ctx = launchWeekContext(library, sched);
        assert.strictEqual(ctx.rank, undefined);
        assert.strictEqual(ctx.total, 3);
        assert.deepStrictEqual(ctx.siblings.map((s) => s.slug), ['beta', 'gamma', 'alpha']);
    });

    it('negative control: fixture mutations flip rank and total', () => {
        // Gamma out-votes everyone that week -> rank 1 (was 2).
        const boosted = library.map((l) => (l.slug === 'gamma' ? { ...l, votes: 500 } : l));
        assert.strictEqual(launchWeekContext(boosted, gamma).rank, 1);
        // The scheduled row going live joins M and takes rank 1.
        const wentLive = library.map((l) => (l.slug === 'sched' ? { ...l, status: 'live' } : l));
        const ctx = launchWeekContext(wentLive, gamma);
        assert.strictEqual(ctx.total, 4);
        assert.strictEqual(ctx.rank, 3);
    });
});

describe('launchFacts with week context', () => {
    const ctx = launchWeekContext(library, gamma);
    const subject = { votes: 20, comments: 1, publishedAt: new Date('2026-11-27T12:00:00Z') };

    it('renders week, week rank and maker from real fields', () => {
        const rows = launchFacts(subject, undefined, formatDate, {
            weekKey: ctx.key,
            weekRange: '23 Nov – 29 Nov',
            weekRank: ctx.rank,
            weekTotal: ctx.total,
            makerName: 'Ada Lovelace',
            makerHref: '/maker/ada',
        });
        const byLabel = new Map(rows.map((r) => [r.label, r]));
        assert.strictEqual(byLabel.get('Week')?.value, '2026-W48 · 23 Nov – 29 Nov');
        assert.strictEqual(byLabel.get('Week rank')?.value, '#2 of 3');
        assert.strictEqual(byLabel.get('Backed')?.value, '20 times');
        assert.strictEqual(byLabel.get('Maker')?.value, 'Ada Lovelace');
        assert.strictEqual(byLabel.get('Maker')?.href, '/maker/ada');
    });

    it('omits the rank row and link when the data does not support them', () => {
        const rows = launchFacts(subject, undefined, formatDate, {
            weekKey: '2026-W48',
            weekRange: '23 Nov – 29 Nov',
            makerName: 'Ada Lovelace',
        });
        assert.strictEqual(rows.find((r) => r.label === 'Week rank'), undefined);
        assert.strictEqual(rows.find((r) => r.label === 'Maker')?.href, undefined);
        const noMaker = launchFacts(subject, undefined, formatDate, {});
        assert.strictEqual(noMaker.find((r) => r.label === 'Maker'), undefined);
        assert.strictEqual(noMaker.find((r) => r.label === 'Week'), undefined);
    });
});

describe('launch embed snippet', () => {
    it('is the rank badge for the launch route, with UTM attribution', () => {
        const html = buildRankBadgeHtml({ slug: 'gamma', name: 'Gamma', rank: 2 });
        assert.ok(html.includes(embedProfileUrl('launches', 'gamma').replace(/&/g, '&amp;')));
        assert.ok(html.includes('#2'));
        assert.ok(!html.includes('undefined'));
    });

    it('renders copyable on the launch page from buildRankBadgeHtml', () => {
        const page = readFileSync(new URL('../pages/launches/[slug].astro', import.meta.url), 'utf8');
        assert.match(page, /data-launch-embed-snippet/);
        assert.match(page, /buildRankBadgeHtml\(/);
    });
});

describe('launch schema graph', () => {
    const fixture = {
        slug: 'gamma',
        name: 'Gamma',
        tagline: 'Quiet charts for loud teams.',
        url: 'https://gamma.example',
        maker: 'Ada Lovelace',
        votes: 20,
        comments: 1,
        badge: 'New',
        status: 'live',
        publishedAt: '2026-11-27T12:00:00Z',
    };
    const week = launchWeekContext(library, gamma);
    const graph = launchSchemaGraph(fixture, 'https://www.whyknot.live', { week, category: 'Analytics' });
    const nodes = (graph['@graph'] as Array<Record<string, unknown>>) ?? [];
    const byType = (type: string) => nodes.find((n) => n['@type'] === type);

    it('parses as JSON and carries the page facts', () => {
        const parsed = JSON.parse(JSON.stringify(graph));
        const app = (parsed['@graph'] as Array<Record<string, unknown>>).find((n) => n['@type'] === 'WebApplication');
        assert.strictEqual(app?.name, 'Gamma');
        assert.strictEqual(app?.url, 'https://gamma.example');
        assert.strictEqual(app?.mainEntityOfPage, 'https://www.whyknot.live/launches/gamma');
        assert.strictEqual(app?.datePublished, '2026-11-27');
        assert.strictEqual(app?.applicationCategory, 'Analytics');
        assert.deepStrictEqual(app?.author, { '@type': 'Person', name: 'Ada Lovelace' });
    });

    it('breadcrumb walks Home > Launches > the launch', () => {
        const crumb = byType('BreadcrumbList') as { itemListElement: Array<Record<string, unknown>> };
        assert.deepStrictEqual(
            crumb.itemListElement.map((i) => [i.position, i.name, i.item]),
            [
                [1, 'Home', 'https://www.whyknot.live'],
                [2, 'Launches', 'https://www.whyknot.live/launches'],
                [3, 'Gamma', 'https://www.whyknot.live/launches/gamma'],
            ],
        );
    });

    it('FAQPage pairs equal the visible pairs and carry the rank fact', () => {
        const pairs = launchFaqPairs(fixture, week);
        const faq = byType('FAQPage') as { mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }> };
        assert.deepStrictEqual(
            faq.mainEntity.map((q) => [q.name, q.acceptedAnswer.text]),
            pairs.map((p) => [p.question, p.answer]),
        );
        assert.match(pairs[1].answer, /#2 of 3/);
        assert.match(pairs[1].answer, /2026-W48/);
    });

    it('a scheduled launch gets no rank claim anywhere in the graph', () => {
        const scheduled = { ...fixture, status: 'scheduled', votes: 0, comments: 0 };
        const schedWeek = launchWeekContext(library, sched);
        const text = JSON.stringify(launchSchemaGraph(scheduled, 'https://www.whyknot.live', { week: schedWeek }));
        assert.doesNotMatch(text, /#\d+ of \d+/);
        assert.match(text, /scheduled/);
    });

    it('omits author and url fallback honestly when the fields are absent', () => {
        const bare = launchSchemaGraph({ slug: 'gamma', name: 'Gamma', publishedAt: '2026-11-27T12:00:00Z' }, 'https://www.whyknot.live');
        const app = ((bare['@graph'] as Array<Record<string, unknown>>).find((n) => n['@type'] === 'WebApplication'));
        assert.strictEqual(app?.url, 'https://www.whyknot.live/launches/gamma');
        assert.strictEqual('author' in app!, false);
        assert.strictEqual('description' in app!, false);
    });
});

describe('the launch page wiring', () => {
    const page = readFileSync(new URL('../pages/launches/[slug].astro', import.meta.url), 'utf8');

    it('passes meta type, published time and schema from real fields', () => {
        assert.match(page, /schema=\{schema\}/);
        assert.match(page, /type="product"/);
        assert.match(page, /publishedTime=\{/);
        assert.match(page, /launchSchemaGraph\(/);
    });

    it('builds the strip from launchWeekContext, not the old arbitrary related list', () => {
        assert.match(page, /launchWeekContext\(/);
        assert.match(page, /More from week/);
        assert.doesNotMatch(page, /const related =/);
        assert.doesNotMatch(page, /makerLaunches\.map/);
    });

    it('renders the same FAQ pairs the schema carries', () => {
        assert.match(page, /launchFaqPairs\(/);
        assert.match(page, /class="faq-list"/);
    });
});

describe('the badges page context lookup', () => {
    const page = readFileSync(new URL('../pages/badges.astro', import.meta.url), 'utf8');

    it('looks entities up by slug, the field the collections expose', () => {
        assert.match(page, /s\.slug === siteSlug/);
        assert.match(page, /l\.slug === launchSlug/);
        assert.doesNotMatch(page, /\.id === (siteSlug|launchSlug)/);
        assert.doesNotMatch(page, /slug: (site|launch|exampleSite|exampleLaunch)\.id/);
    });
});
