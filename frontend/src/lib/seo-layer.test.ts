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
import { isoWeekBounds, launchWeekContext, weekKey, weeklyWinners } from './launch-events';
import { launchFacts } from './launch-facts';
import { launchFaqPairs, launchSchemaGraph } from './launch-schema';
import { buildRankBadgeHtml, embedProfileUrl } from './embed-badges';

const formatDate = (value: Date | string) =>
    (value instanceof Date ? value : new Date(value)).toISOString().slice(0, 10);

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

    // Reviewer-probed ISO edges (m1): W52/W01/W53 at year boundaries.
    it('holds at ISO year edges: 2022-W52, 2020-W01, 2020-W53', () => {
        const cases = [
            ['2023-01-01T12:00:00Z', '2022-W52', '2022-12-26', '2023-01-01'],
            ['2019-12-30T12:00:00Z', '2020-W01', '2019-12-30', '2020-01-05'],
            ['2020-12-31T12:00:00Z', '2020-W53', '2020-12-28', '2021-01-03'],
            ['2021-01-03T12:00:00Z', '2020-W53', '2020-12-28', '2021-01-03'],
        ] as const;
        for (const [input, key, monday, sunday] of cases) {
            const bounds = isoWeekBounds(input);
            assert.strictEqual(bounds.key, key, `${input} key`);
            assert.strictEqual(formatDate(bounds.monday), monday, `${input} monday`);
            assert.strictEqual(formatDate(bounds.sunday), sunday, `${input} sunday`);
            assert.strictEqual(bounds.monday.getUTCDay(), 1, `${input} monday is a Monday`);
            assert.strictEqual(bounds.sunday.getUTCDay(), 0, `${input} sunday is a Sunday`);
            assert.strictEqual(
                bounds.sunday.valueOf() - bounds.monday.valueOf(),
                6 * 24 * 60 * 60 * 1000,
                `${input} span`,
            );
            assert.strictEqual(weekKey(bounds.monday), key, `${input} monday in same week`);
            assert.strictEqual(weekKey(bounds.sunday), key, `${input} sunday in same week`);
        }
    });
});

describe('launchWeekContext', () => {
    it('derives week rank and total from the same-week live launches only', () => {
        // Velocity at the newest-live anchor (2026-12-01): beta > gamma > alpha.
        const ctx = launchWeekContext(library, gamma);
        assert.strictEqual(ctx.key, '2026-W48');
        assert.strictEqual(ctx.rank, 2);
        assert.strictEqual(ctx.total, 3, 'scheduled same-week row must not count toward M');
        assert.deepStrictEqual(
            ctx.siblings.map((s) => s.slug),
            ['beta', 'alpha'],
        );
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
        assert.deepStrictEqual(
            ctx.siblings.map((s) => s.slug),
            ['beta', 'gamma', 'alpha'],
        );
    });

    it('B1: the rank-1 launch is the weeklyWinners winner for the same week (scheduled row at 99 votes never wins)', () => {
        // Reviewer probe shape: `sched` carries 99 votes in 2026-W48. Before the
        // fix weeklyWinners crowned sched while launchWeekContext ranked beta #1.
        const winner = weeklyWinners(library).get('2026-W48');
        assert.strictEqual(winner?.slug, 'beta');
        assert.notStrictEqual(winner?.slug, 'sched', 'a scheduled launch is never a winner');
        const rank1 = library
            .filter((l) => l.status === 'live' && weekKey(l.publishedAt) === '2026-W48')
            .find((l) => launchWeekContext(library, l).rank === 1);
        assert.strictEqual(rank1?.slug, winner?.slug, 'facts rank-1 and winners archive must agree');
        // A scheduled row in a later week creates no winner week of its own.
        const futureSched = {
            slug: 'future-sched',
            votes: 999,
            comments: 0,
            status: 'scheduled',
            publishedAt: '2027-01-05T12:00:00Z',
        };
        const winners = weeklyWinners([...library, futureSched]);
        assert.strictEqual(winners.has(weekKey(futureSched.publishedAt)), false);
        assert.strictEqual(winners.get('2026-W48')?.slug, 'beta');
    });

    it('m2: velocity ties break by slug ascending, whatever the input order', () => {
        const tieA = { slug: 'tie-a', votes: 10, comments: 1, status: 'live', publishedAt: '2026-11-25T12:00:00Z' };
        const tieB = { slug: 'tie-b', votes: 10, comments: 1, status: 'live', publishedAt: '2026-11-25T12:00:00Z' };
        for (const order of [
            [tieA, tieB],
            [tieB, tieA],
        ]) {
            assert.strictEqual(launchWeekContext(order, tieA).rank, 1, 'tie-a must win the tie in both orders');
            assert.strictEqual(launchWeekContext(order, tieB).rank, 2);
            assert.strictEqual(weeklyWinners(order).get('2026-W48')?.slug, 'tie-a');
        }
    });

    it('N1: velocity ties break by votes descending, then slug (matches weeklyWinners)', () => {
        // b2 probe shape: equal velocity (4 + 2*3 = 10, same publishedAt) with
        // differing votes. weeklyWinners crowns the higher-vote row; the context
        // rank-1 must be the same launch in both input orders — and the winners
        // archive board order must carry the same votes tie-break.
        const aaa = { slug: 'aaa', votes: 4, comments: 2, status: 'live', publishedAt: '2026-11-25T12:00:00Z' };
        const bbb = { slug: 'bbb', votes: 10, comments: 0, status: 'live', publishedAt: '2026-11-25T12:00:00Z' };
        for (const order of [
            [aaa, bbb],
            [bbb, aaa],
        ]) {
            assert.strictEqual(weeklyWinners(order).get('2026-W48')?.slug, 'bbb');
            assert.strictEqual(launchWeekContext(order, bbb).rank, 1, 'bbb must rank #1 on the votes tie-break');
            assert.strictEqual(launchWeekContext(order, aaa).rank, 2);
        }
        const winnersPage = readFileSync(new URL('../pages/launches/winners/[week].astro', import.meta.url), 'utf8');
        assert.match(winnersPage, /launchVelocity\(b, now\) - launchVelocity\(a, now\)\s*\|\|\s*b\.votes - a\.votes/);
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
        assert.strictEqual(
            rows.find((r) => r.label === 'Week rank'),
            undefined,
        );
        assert.strictEqual(rows.find((r) => r.label === 'Maker')?.href, undefined);
        const noMaker = launchFacts(subject, undefined, formatDate, {});
        assert.strictEqual(
            noMaker.find((r) => r.label === 'Maker'),
            undefined,
        );
        assert.strictEqual(
            noMaker.find((r) => r.label === 'Week'),
            undefined,
        );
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
        // m7: the call site passes the derived week rank + its week scope, not a stored rank.
        assert.match(page, /buildRankBadgeHtml\(\s*\{\s*slug: launch\.slug,\s*name: launch\.name,\s*rank: week\.rank/);
        assert.match(page, /week: \{ total: week\.total, week: week\.key \}/);
        // Scheduled omission path: runtime rank is undefined for a scheduled
        // subject, and the page ternary turns exactly that into an empty snippet.
        assert.strictEqual(launchWeekContext(library, sched).rank, undefined);
        assert.match(page, /week\.rank !== undefined\s*\? buildRankBadgeHtml\(/);
        assert.match(page, /: '';/);
    });

    it('m4: the on-page snippet has a copy button that copies the code text', () => {
        const page = readFileSync(new URL('../pages/launches/[slug].astro', import.meta.url), 'utf8');
        assert.match(page, /data-launch-copy/, 'copy button present, mirroring /badges data-copy');
        assert.match(page, /Copy snippet/);
        assert.match(page, /navigator\.clipboard\.writeText\(/);
        assert.match(page, /data-launch-embed-snippet/, 'the copied text is the rendered code element');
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

    it('carries the page facts', () => {
        // m7: the old JSON.parse(JSON.stringify(...)) round-trip was near-tautological;
        // the field asserts below on the graph itself are the real content.
        const app = byType('WebApplication');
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
        // m5: one count, one word — FAQ/schema say "backed N times", as the facts row does.
        assert.match(pairs[1].answer, /backed 20 times/);
        assert.doesNotMatch(pairs[1].answer, /upvote/i);
        const oneBacked = launchFaqPairs({ ...fixture, votes: 1 }, week);
        assert.match(oneBacked[1].answer, /backed 1 time/);
    });

    it('a scheduled launch gets no rank claim and no datePublished anywhere in the graph', () => {
        // m7 pairing fix: the scheduled fixture IS `sched`, paired with sched's own week context.
        const scheduled = {
            slug: 'sched',
            name: 'Sched',
            status: 'scheduled',
            votes: 99,
            comments: 9,
            publishedAt: '2026-11-26T12:00:00Z',
        };
        const schedWeek = launchWeekContext(library, sched);
        const graph2 = launchSchemaGraph(scheduled, 'https://www.whyknot.live', { week: schedWeek });
        const text = JSON.stringify(graph2);
        assert.doesNotMatch(text, /#\d+ of \d+/);
        assert.match(text, /scheduled/);
        // m3: a launch that has not opened carries no publication date claim.
        assert.doesNotMatch(text, /datePublished/);
        const app = (graph2['@graph'] as Array<Record<string, unknown>>).find((n) => n['@type'] === 'WebApplication');
        assert.strictEqual('datePublished' in app!, false);
    });

    it('omits author and url fallback honestly when the fields are absent', () => {
        const bare = launchSchemaGraph(
            { slug: 'gamma', name: 'Gamma', publishedAt: '2026-11-27T12:00:00Z' },
            'https://www.whyknot.live',
        );
        const app = (bare['@graph'] as Array<Record<string, unknown>>).find((n) => n['@type'] === 'WebApplication');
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
        // m3: scheduled pages omit the meta field instead of publishing a future time.
        assert.match(page, /publishedTime=\{launch\.status === 'scheduled' \? undefined :/);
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
