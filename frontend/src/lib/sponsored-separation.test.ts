/**
 * C3 — sponsored separation, provable (docs/roadmap/CONSTRAINTS.md:17-22).
 *
 * C3 asks for four things from the code: a sponsored launch is always labelled,
 * the label is neutral (never a merit colour), no sponsored field reaches a
 * ranking or ordering input, and the separation is measured rather than
 * asserted. Only the source can see a comparator that reads `sponsored` or a
 * merit-coloured label, so this guard reads source the way the neighbouring
 * guards do (launch-board-tabs.test.ts, ranked-board.test.ts) and also runs
 * the real ranking functions.
 *
 * Two detectors, because a declared input and a body read can each lie
 * separately: the ordering spans below name the exact source that decides an
 * order, and the signature shape check pins every scoring function's declared
 * input to exactly the four published fields — a renamed money field with no
 * "sponsor" substring still fails there. Board ordering now lives in
 * launch-boards.ts, so the spans follow it there and at the sorts the pages
 * still own; a missing anchor fails loudly instead of passing quietly.
 *
 * Reconciled 9 Dec 2026 from the two competing drafts at this path (the l56
 * span-table guard and the l58 signature guard, neither landed): the span
 * set is the l56 base repointed to the current board structure, the signature
 * core and its detector controls are the l58 contribution, and the runtime
 * twins cover the frontend winner formula too. (`sponsored`/`sponsoredUntil`
 * are the content-schema fields; a third trips the schema check below.)
 *
 * It goes RED if:
 *   - a listed ranking/ordering span reads a sponsored field (planted leak:
 *     see the negative-control cases at the bottom);
 *   - a scoring input declares any field beyond votes, comments,
 *     votesBySource and publishedAt, whatever it is named;
 *   - a sponsored card, detail page or newsletter deal stops rendering the tag;
 *   - `.sponsored-tag` borrows a merit token, a literal colour, or resolves to
 *     anything but the neutral `--color-sponsored-*` tokens;
 *   - the declared ranking inputs gain a sponsored field, or the metrics proof
 *     loses label coverage / per-slot CTR / occupancy;
 *   - a third-party display-ad unit appears anywhere in the two source trees.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { VOTE_WEIGHTS, backingVelocity, decayedVelocity, rankedBoard } from './ranking';
import { launchEventVelocity } from './launch-events';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** The source minus its comments, so explanatory prose can never satisfy a markup check. */
const withoutComments = (source: string) =>
    source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '');

/**
 * Every ranking or ordering input in the project, found by reading the code:
 * each entry is the exact span that decides an order. A sponsored field in any
 * of these changes what a reader sees first, which C3 forbids.
 */
interface OrderingSpan {
    /** What the span orders, with its file:line in the repository. */
    label: string;
    /** Path relative to this test file. */
    file: string;
    /** First line of the span. */
    from: string;
    /** Last line of the span. */
    to: string;
}

const ORDERING_SPANS: OrderingSpan[] = [
    {
        label: 'velocity ranking input (frontend/src/lib/ranking.ts:116-125)',
        file: './ranking.ts',
        from: 'export function backingVelocity(',
        to: '(weightedVotes(launch.votes, launch.votesBySource) + launch.comments * 3) / daysLive(launch.publishedAt, now)',
    },
    {
        label: 'ranked board order (frontend/src/lib/ranking.ts:141-148)',
        file: './ranking.ts',
        from: 'export function rankedBoard',
        to: '.map((launch, index) => ({ rank: index + 1, launch }))',
    },
    {
        label: 'launch velocity delegate (frontend/src/lib/content.ts:193-195)',
        file: './content.ts',
        from: 'export function launchVelocity',
        to: 'return backingVelocity(launch, now);',
    },
    {
        label: 'site score order (frontend/src/lib/content.ts:87-97)',
        file: './content.ts',
        from: 'export async function getFlatSites',
        to: 'const rows = await loadSiteRows',
    },
    {
        label: 'site score order after claims (frontend/src/lib/content.ts:100-102)',
        file: './content.ts',
        from: 'const claims = await approvedClaims();',
        to: 'applyVerifiedClaims([], merged, claims).sites.sort((a, b) => b.score - a.score);',
    },
    {
        label: 'stored launch rank order (frontend/src/lib/content.ts:138-145)',
        file: './content.ts',
        from: 'export async function getFlatLaunches',
        to: 'if (!apiBase) return curated;',
    },
    {
        label: "today's board delegation (frontend/src/pages/launches/index.astro:24-26)",
        file: '../pages/launches/index.astro',
        from: 'const todays = todayLaunches(launches);',
        to: 'const board = rankedBoard(todays, now);',
    },
    {
        label: 'week board newest-first sort (frontend/src/pages/launches/week.astro:19-21)',
        file: '../pages/launches/week.astro',
        from: "const board = boardRows('week', launches).sort(",
        to: '(a, b) => b.publishedAt.valueOf() - a.publishedAt.valueOf()',
    },
    {
        label: 'month board newest-first sort (frontend/src/pages/launches/month.astro:22-24)',
        file: '../pages/launches/month.astro',
        from: "const board = boardRows('month', launches).sort(",
        to: '(a, b) => b.publishedAt.valueOf() - a.publishedAt.valueOf()',
    },
    {
        label: 'upcoming board delegation (frontend/src/pages/launches/upcoming.astro:22-23)',
        file: '../pages/launches/upcoming.astro',
        from: "const upcoming = boardRows('upcoming', launches);",
        to: 'const counts = boardCounts(launches);',
    },
    {
        label: 'rising board delegation (frontend/src/pages/launches/rising.astro:18-19)',
        file: '../pages/launches/rising.astro',
        from: "const board = boardRows('rising', launches);",
        to: 'const counts = boardCounts(launches);',
    },
    {
        label: 'weekly winners order (frontend/src/pages/launches/winners/[week].astro:29-35)',
        file: '../pages/launches/winners/[week].astro',
        from: 'const weekBoard = liveLaunches',
        to: '.sort((a, b) => launchVelocity(b, now) - launchVelocity(a, now) || b.votes - a.votes || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));',
    },
    {
        label: 'today filter (frontend/src/lib/launch-boards.ts:116-119)',
        file: './launch-boards.ts',
        from: 'export function todayLaunches',
        to: 'return live.filter((launch) => launch.publishedAt.toISOString().slice(0, 10) === today);',
    },
    {
        label: 'week board filter (frontend/src/lib/launch-boards.ts:160-167)',
        file: './launch-boards.ts',
        from: 'function weekRows',
        to: 'return time >= start && time < end;',
    },
    {
        label: 'month board filter (frontend/src/lib/launch-boards.ts:140-142)',
        file: './launch-boards.ts',
        from: 'function monthRows',
        to: 'return liveOnly(launches).filter((launch) => isIn30dWindow(launch.publishedAt, now));',
    },
    {
        label: 'rising velocity order (frontend/src/lib/launch-boards.ts:146-150)',
        file: './launch-boards.ts',
        from: 'function risingRows',
        to: 'return [...liveOnly(launches)].sort((a, b) => velocity(b) - velocity(a));',
    },
    {
        label: 'upcoming soonest-first order (frontend/src/lib/launch-boards.ts:154-158)',
        file: './launch-boards.ts',
        from: 'function upcomingRows',
        to: '.sort((a, b) => a.publishedAt.valueOf() - b.publishedAt.valueOf());',
    },
    {
        label: 'winners week order (frontend/src/lib/launch-boards.ts:162-167)',
        file: './launch-boards.ts',
        from: 'function winnersRows',
        to: '.map((week) => ({ week, winner: winners.get(week)! }));',
    },
    {
        label: 'weekly winners pick (frontend/src/lib/launch-events.ts:172-203)',
        file: './launch-events.ts',
        from: 'export function weeklyWinners',
        to: 'if (best) winners.set(key, best);',
    },
    {
        label: 'trending score order (frontend/src/pages/trending/index.astro:12-14)',
        file: '../pages/trending/index.astro',
        from: 'const sites = await getFlatSites();',
        to: 'const ranked = rankByScoreTrustFirst(sites, (a, b) => a.name.localeCompare(b.name));',
    },
    {
        label: 'sites index order (frontend/src/pages/sites/index.astro:17-19)',
        file: '../pages/sites/index.astro',
        from: 'const ordered = [...sites].sort(',
        to: 'new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()',
    },
    {
        label: 'discover board order (frontend/src/lib/discover.ts:25-28)',
        file: './discover.ts',
        from: 'export async function loadDiscoverBoard',
        to: 'return rankByScoreTrustFirst(sites).slice(0, DISCOVER_CARD_LIMIT);',
    },
    {
        label: 'alternatives order (frontend/src/lib/alternatives.ts:80-85)',
        file: './alternatives.ts',
        from: 'rows.sort((a, b) => {',
        to: 'return a.site.slug.localeCompare(b.site.slug)',
    },
    {
        label: 'newsletter rising/deals issue order (frontend/src/lib/newsletter-archive.ts:175)',
        file: './newsletter-archive.ts',
        from: 'return merged.slice().sort',
        to: 'b.number - a.number)',
    },
    {
        label: 'discover client-side sort (frontend/src/pages/discover/index.astro:127-132)',
        file: '../pages/discover/index.astro',
        from: 'visible.sort((a, b) => {',
        to: "return Number(b.getAttribute('data-score')) - Number(a.getAttribute('data-score'));",
    },
    {
        label: 'rss order (frontend/src/pages/rss.xml.ts:9)',
        file: '../pages/rss.xml.ts',
        from: 'const sites = [...(await getFlatSites())].sort',
        to: '(a, b) => b.publishedAt.valueOf() - a.publishedAt.valueOf()',
    },
    {
        label: 'new-sites order (frontend/src/pages/new/index.astro:12)',
        file: '../pages/new/index.astro',
        from: 'const sites = (await getFlatSites()).sort',
        to: '(a, b) => b.publishedAt.valueOf() - a.publishedAt.valueOf()',
    },
    {
        label: 'public catalog order (backend/src/utils/catalog.ts:112-116)',
        file: '../../../backend/src/utils/catalog.ts',
        from: 'export function sortPublicLaunches',
        to: 'return day !== 0 ? day : a.name.localeCompare(b.name)',
    },
    {
        label: 'backend velocity input (backend/src/utils/launch-events.ts:97-108)',
        file: '../../../backend/src/utils/launch-events.ts',
        from: 'export function launchEventVelocity(',
        to: 'return (votes + launch.comments * 3) / days;',
    },
    {
        label: 'backend week-winner tie-break (backend/src/utils/launch-events.ts:133-143)',
        file: '../../../backend/src/utils/launch-events.ts',
        from: 'const score = launchEventVelocity(launch, anchor);',
        to: 'best = launch;',
    },
];

/** The span's own source text, from `from` through the end of `to`. */
function sliceSpan(span: OrderingSpan, source = withoutComments(read(span.file))): string {
    const norm = (s: string) =>
        s
            .replace(/\s+/g, ' ')
            .replace(/\(\s+/g, '(')
            .replace(/,\s*\)/g, ')')
            .replace(/\s+\)/g, ')');
    const haystack = norm(source);
    const fromNorm = norm(span.from);
    const toNorm = norm(span.to);
    const start = haystack.indexOf(fromNorm);
    assert.ok(start >= 0, `${span.label}: its start anchor is missing (${JSON.stringify(span.from)})`);
    const end = haystack.indexOf(toNorm, start);
    assert.ok(end >= 0, `${span.label}: its end anchor is missing (${JSON.stringify(span.to)})`);
    return haystack.slice(start, end + toNorm.length);
}

function assertNoSponsoredIn(span: string, label: string): void {
    assert.doesNotMatch(span, /sponsor/i, `${label} reads a sponsored field`);
}

/** The three sponsored fields the content schema declares, read from the schema itself. */
function sponsoredSchemaFields(schema: string): string[] {
    const fields = [...schema.matchAll(/^\s*(sponsored\w*):/gm)].map((match) => match[1]);
    assert.ok(fields.length >= 2, `the launch schema declares its sponsored fields (found ${fields.length})`);
    return fields;
}

describe('C3: no sponsored field reaches a ranking input', () => {
    it('declares exactly the schema fields this guard knows about', () => {
        const schema = read('./../content.config.ts');
        assert.deepStrictEqual(sponsoredSchemaFields(schema), ['sponsored', 'sponsoredUntil']);
        // A new field would land here first: it must be named in this guard before it can be proved.
        assert.throws(() =>
            assert.deepStrictEqual(sponsoredSchemaFields(`${schema}\n  sponsoredBoost: z.boolean()`), [
                'sponsored',
                'sponsoredUntil',
            ]),
        );
    });

    for (const span of ORDERING_SPANS) {
        it(`${span.label} reads no sponsored field`, () => {
            assertNoSponsoredIn(sliceSpan(span), span.label);
        });
    }

    it('ranks two launches identically whatever their sponsored flag says', () => {
        const now = new Date('2026-12-06T12:00:00Z').valueOf();
        const publishedAt = new Date(now - 24 * 60 * 60 * 1000);
        const base = { votes: 10, comments: 2, publishedAt };
        const paid = { ...base, slug: 'paid', votes: 4, sponsored: true };
        const organic = { ...base, slug: 'organic', votes: 10, sponsored: false };
        const paidOff = { ...paid, sponsored: false };
        // Same numbers, flag flipped: the velocity and the order do not move.
        assert.strictEqual(backingVelocity(paid, now), backingVelocity(paidOff, now));
        const honest = rankedBoard([paid, organic], now).map((row) => row.launch.slug);
        const flipped = rankedBoard([paidOff, { ...organic, sponsored: true }], now).map((row) => row.launch.slug);
        assert.deepStrictEqual(honest, ['organic', 'paid']);
        assert.deepStrictEqual(flipped, honest);
    });

    it('gives two identical launches the same winner-formula and decayed velocity, sponsored or not', () => {
        const now = new Date('2026-12-06T12:00:00Z').valueOf();
        const plain = { slug: 'plain', votes: 40, comments: 2, publishedAt: new Date(now - 3 * 24 * 60 * 60 * 1000) };
        const paid = { ...plain, slug: 'paid', sponsored: true, paid: true, promoted: true, slot: 'launch-boost' };
        assert.strictEqual(launchEventVelocity(paid, now), launchEventVelocity(plain, now));
        assert.strictEqual(
            decayedVelocity(backingVelocity(paid, now), paid.publishedAt, now),
            decayedVelocity(backingVelocity(plain, now), plain.publishedAt, now),
        );
    });

    it('keeps a paid entry behind a better organic one (negative control)', () => {
        const now = new Date('2026-12-06T12:00:00Z').valueOf();
        const publishedAt = new Date(now - 24 * 60 * 60 * 1000);
        const paidSlow = { slug: 'paid-slow', votes: 4, comments: 0, publishedAt, sponsored: true };
        const organicFast = { slug: 'organic-fast', votes: 90, comments: 10, publishedAt, sponsored: false };
        const honest = rankedBoard([paidSlow, organicFast], now).map((row) => row.launch.slug);
        assert.deepStrictEqual(honest, ['organic-fast', 'paid-slow']);
        // The fixture that must fail: a comparator that reads the flag puts the paid row first.
        const leaky = [...[paidSlow, organicFast]].sort(
            (a, b) => Number(b.sponsored) - Number(a.sponsored) || backingVelocity(b, now) - backingVelocity(a, now),
        );
        assert.notDeepStrictEqual(
            leaky.map((row) => row.slug),
            honest,
        );
    });

    it('goes red when a real ordering site is planted with a sponsored comparator (negative control)', () => {
        const week = ORDERING_SPANS.find((span) => span.file.endsWith('week.astro'));
        assert.ok(week, 'the week board is in the span table');
        const planted = withoutComments(read(week.file)).replace(
            "const board = boardRows('week', launches).sort(",
            "const board = boardRows('week', launches).sort((a, b) => Number(b.sponsored) - Number(a.sponsored) || (",
        );
        assert.notStrictEqual(planted, withoutComments(read(week.file)), 'the fixture planted a leak');
        assert.throws(
            () => assertNoSponsoredIn(sliceSpan(week, planted), 'week.astro planted'),
            /reads a sponsored field/,
        );
    });
});

/** The four fields the published formula reads, and nothing else. */
const SCORING_FIELDS = ['comments', 'publishedAt', 'votes', 'votesBySource'];

/** A field name that means money: sponsorship must never appear in one. */
const MONEY_FIELD = /^(sponsor(ed|ship)?|paid|promot(ed|ion)?|advert(is\w*)?|ad_?slot|display_?ad|commercial)$/i;

/** Remove comments so a sentence about sponsorship cannot trip a field scan. */
function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}

/**
 * Every field named in a function's parameter list, plus the fields of any
 * local object type (`type Money = { ... }` / `interface Money { ... }`) those
 * parameters point at (`money?: Money` -> `paid`). One level of aliasing on
 * purpose: the thing a lane adds is a field on the input or a small alias
 * beside it, and both are caught. The alias body must open at the declaration,
 * so a non-object alias (`type VotesBySource = Partial<...>`) never expands
 * into whatever brace comes next in the file.
 */
function scoringFields(source: string, fn: string): string[] {
    const src = stripComments(source);
    const start = src.indexOf(`function ${fn}`);
    assert.notStrictEqual(start, -1, `${fn} not found in the source under test`);

    const end = src.indexOf('):', start);
    const signature = src.slice(start, end === -1 ? src.length : end);

    const names = new Set<string>();
    const typeOf = new Map<string, string>();

    // `name?: Type` pairs. `Pick<...>` names are quoted, so they are read below.
    for (const match of signature.matchAll(/(\w+)\s*\??\s*:\s*([A-Za-z_$][\w$]*)/g)) {
        const [, name, typeName] = match;
        if (['launch', 'launches', 'input', 'now'].includes(name)) continue;
        names.add(name);
        typeOf.set(name, typeName);
    }

    // `Pick<ScoredLaunchInput, 'a' | 'b'>` keeps its names as quoted strings.
    const pick = signature.match(/Pick<[^,]+,\s*([^>]*)>/);
    if (pick) {
        for (const quoted of pick[1].matchAll(/'([\w$]+)'/g)) names.add(quoted[1]);
    }

    for (const typeName of typeOf.values()) {
        const body = src.match(
            new RegExp(`(?:type\\s+${typeName}\\s*=\\s*\\{|interface\\s+${typeName}\\b[^{]*\\{)([^}]*)`),
        );
        if (!body) continue;
        for (const field of body[1].matchAll(/(\w+)\s*\??\s*:/g)) names.add(field[1]);
    }

    return [...names];
}

function moneyFields(source: string, fn: string): string[] {
    return scoringFields(source, fn).filter((name) => MONEY_FIELD.test(name));
}

describe('C3: the declared shape of a ranking input', () => {
    it('backingVelocity accepts only the four published scoring fields', () => {
        const fields = scoringFields(read('./ranking.ts'), 'backingVelocity');
        // If the detector goes blind this fails on the empty set, not on the money check.
        assert.deepStrictEqual(fields.sort(), SCORING_FIELDS);
        assert.deepStrictEqual(moneyFields(read('./ranking.ts'), 'backingVelocity'), []);
    });

    it('rankedBoard sorts on the same four fields and nothing else', () => {
        const source = read('./ranking.ts');
        assert.deepStrictEqual(scoringFields(source, 'rankedBoard').sort(), SCORING_FIELDS);
        assert.deepStrictEqual(moneyFields(source, 'rankedBoard'), []);
    });

    it('launchEventVelocity reads the same four fields through its Pick (frontend)', () => {
        const source = read('./launch-events.ts');
        assert.deepStrictEqual(scoringFields(source, 'launchEventVelocity').sort(), SCORING_FIELDS);
        assert.deepStrictEqual(moneyFields(source, 'launchEventVelocity'), []);
    });

    it('the backend copy of the winner formula reads only the same four fields', () => {
        // backend/src/utils/launch-events.ts keeps its own inlined copy of the formula, so a
        // sponsored read added there would move an admin winner without touching the frontend.
        const source = read('../../../backend/src/utils/launch-events.ts');
        assert.deepStrictEqual(scoringFields(source, 'launchEventVelocity').sort(), SCORING_FIELDS);
        assert.deepStrictEqual(moneyFields(source, 'launchEventVelocity'), []);
    });

    it('the vote weights have no money-shaped source', () => {
        for (const source of Object.keys(VOTE_WEIGHTS)) {
            assert.ok(!MONEY_FIELD.test(source), `vote source "${source}" looks like a paid tier`);
        }
    });
});

describe('C3: the signature detector itself (negative controls)', () => {
    it('catches a sponsored field planted in a ranking input', () => {
        const planted = `
            export function backingVelocity(
                launch: { votes: number; comments: number; sponsored?: boolean; publishedAt: Date },
                now: number
            ): number { return 0 }
        `;
        assert.deepStrictEqual(moneyFields(planted, 'backingVelocity'), ['sponsored']);
    });

    it('catches an aliased field, not just the word "sponsored"', () => {
        const aliased = `
            type Money = { paid: boolean }
            export function rankedBoard<T extends { votes: number; money?: Money }>(rows: T[], now: number) { return [] }
        `;
        assert.deepStrictEqual(moneyFields(aliased, 'rankedBoard'), ['paid']);
    });

    it('stays silent on a clean input and on a sponsored field outside the ranking path', () => {
        const clean = `
            interface SponsoredRow { sponsored: boolean; slot: string }
            export function backingVelocity(launch: { votes: number; comments: number; publishedAt: Date }, now: number): number { return 0 }
        `;
        assert.deepStrictEqual(moneyFields(clean, 'backingVelocity'), []);
    });
});

describe('C3: the label renders everywhere a sponsored entry can appear', () => {
    const LABEL_SITES: Array<[file: string, where: string, pattern: RegExp]> = [
        ['../components/LaunchCard.astro', 'a board card', /shownBadge === 'Sponsored' \? \(\s*<SponsoredTag \/>/],
        ['../components/LaunchRow.astro', 'a ranked row', /shownBadge === 'Sponsored' \? \(\s*<SponsoredTag \/>/],
        [
            '../pages/launches/[slug].astro',
            'a launch detail page',
            /\{launch\.sponsored && <SponsoredTag showWhy \/>\}/,
        ],
        [
            '../pages/newsletter/[slug].astro',
            'a newsletter deal',
            /\{entry\.sponsored && <span class="sponsored-tag">Sponsored<\/span>\}/,
        ],
        ['../components/BoostSlot.astro', 'a paid boost slot', /<SponsoredTag showWhy \/>/],
    ];

    for (const [file, where, pattern] of LABEL_SITES) {
        it(`${where} renders the Sponsored tag`, () => {
            assert.match(withoutComments(read(file)), pattern, `${file} must label ${where}`);
        });
    }

    it('names the one source of the label text', () => {
        assert.match(withoutComments(read('../components/SponsoredTag.astro')), /class="sponsored-tag">Sponsored</);
    });

    it('goes red when a label is removed from a real card (negative control)', () => {
        const card = withoutComments(read('../components/LaunchCard.astro'));
        const unlabelled = card.replace('<SponsoredTag />', '');
        assert.notStrictEqual(unlabelled, card, 'the fixture removed the tag');
        assert.throws(() => assert.match(unlabelled, LABEL_SITES[0][2], 'card must label'), /card must label/);
    });
});

describe('C3: the sponsored label is neutral, never a merit colour', () => {
    const MERIT = /--color-(?:accent|success|warning|danger|pick|coral|blue|green|yellow)/;

    function sponsoredTagBlocks(css: string): string[] {
        return [...css.matchAll(/\.sponsored-tag\s*\{([\s\S]*?)\}/g)].map((match) => match[1]);
    }

    function assertColoursAreNeutral(css: string, label: string): void {
        assert.match(css, /color:\s*var\(--color-sponsored-fg\)/, `${label} uses the neutral foreground`);
        assert.match(css, /background:\s*var\(--color-sponsored-bg\)/, `${label} uses the neutral background`);
        assert.match(css, /border:\s*1px dashed var\(--color-sponsored-border\)/, `${label} uses the neutral border`);
        assert.doesNotMatch(css, MERIT, `${label} borrows a merit colour`);
        assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, `${label} hard-codes a colour`);
        assert.doesNotMatch(css, /\brgba?\(/, `${label} hard-codes a colour`);
    }

    it('styles .sponsored-tag with neutral tokens only (frontend/src/styles/components/primitives.css:156-172)', () => {
        const blocks = sponsoredTagBlocks(read('../styles/components/primitives.css'));
        assert.ok(blocks.length >= 2, `both .sponsored-tag blocks exist (found ${blocks.length})`);
        assertColoursAreNeutral(blocks.join('\n'), '.sponsored-tag');
    });

    it('resolves the sponsored tokens to neutral surface text in light and dark (frontend/src/styles/tokens.css:5712-5714, 5764-5766)', () => {
        const tokens = read('../styles/tokens.css');
        for (const declaration of [
            '--color-sponsored-fg: var(--color-text-muted)',
            '--color-sponsored-bg: transparent',
            '--color-sponsored-border: var(--color-border)',
        ]) {
            assert.ok(tokens.split(declaration).length - 1 >= 2, `${declaration} is declared in both themes`);
        }
    });

    it('goes red when the tag borrows a merit colour (negative control)', () => {
        const merit =
            'color: var(--color-sponsored-fg); background: var(--color-sponsored-bg); border: 1px dashed var(--color-sponsored-border); color: var(--color-accent-700);';
        assert.throws(() => assertColoursAreNeutral(merit, 'fixture'), /borrows a merit colour/);
        const literal =
            'color: var(--color-sponsored-fg); background: var(--color-sponsored-bg); border: 1px dashed var(--color-sponsored-border); background: #ffcc00;';
        assert.throws(() => assertColoursAreNeutral(literal, 'fixture'), /hard-codes a colour/);
    });
});

describe('C3: the separation is measured, not asserted', () => {
    const sponsorSource = () => read('../../../backend/src/routes/sponsor.ts');

    function declaredRankInputs(source: string): string[] {
        const list = source.match(/RANK_INPUT_FIELDS = \[([^\]]*)\]/);
        assert.ok(list, 'backend/src/routes/sponsor.ts declares RANK_INPUT_FIELDS');
        return [...list[1].matchAll(/'([^']+)'/g)].map((match) => match[1]);
    }

    it('declares ranking inputs with zero sponsored fields (backend/src/routes/sponsor.ts:511)', () => {
        const source = sponsorSource();
        const fields = declaredRankInputs(source);
        assert.deepStrictEqual(fields, ['rank', 'publishedAt', 'votes', 'comments']);
        const sponsored = fields.filter((field) => /sponsor/i.test(field));
        assert.deepStrictEqual(sponsored, [], `RANK_INPUT_FIELDS contains ${sponsored.join(', ')}`);
    });

    it('serves label coverage, zero-rank proof and per-slot CTR (backend/src/routes/sponsor.ts:519-565)', () => {
        const source = sponsorSource();
        assert.match(source, /labelCoverage: 1/);
        assert.match(source, /rankInputFieldsContainingSponsored: countSponsoredRankInputs/);
        assert.match(source, /ctrPerSlot/);
        assert.match(source, /occupancy/);
        assert.match(source, /export function countSponsoredRankInputs/);
    });

    it('goes red when a sponsored field is declared as a ranking input (negative control)', () => {
        const planted = [...declaredRankInputs(sponsorSource()), 'sponsoredBoost'];
        const leaked = planted.filter((field) => /sponsor/i.test(field));
        assert.deepStrictEqual(leaked, ['sponsoredBoost']);
        assert.throws(() => assert.deepStrictEqual(leaked, []), /sponsoredBoost/);
    });
});

describe('C3: there is no third-party display-ad slot to separate', () => {
    const AD_UNIT =
        /adsbygoogle|googlesyndication|googletagmanager|googletag|doubleclick|amazon-adsystem|ad-unit|ad_unit|adsense|criteo|taboola|outbrain/i;

    function sourceFiles(dir: URL): URL[] {
        const out: URL[] = [];
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const child = new URL(`${entry.name}${entry.isDirectory() ? '/' : ''}`, dir);
            if (entry.isDirectory()) out.push(...sourceFiles(child));
            else if (/\.(?:ts|astro|css)$/.test(entry.name) && !/\.test\./.test(entry.name)) out.push(child);
        }
        return out;
    }

    it('no ad-network unit or script exists in the frontend or backend source', () => {
        const files = [
            ...sourceFiles(new URL('../', import.meta.url)),
            ...sourceFiles(new URL('../../../backend/src/', import.meta.url)),
        ];
        assert.ok(files.length > 50, `walked the source trees (found ${files.length} files)`);
        // The screener inspects other sites' HTML and returns a finding; it never loads their
        // ad unit, so its pattern list is not a placement and is named out of the scan.
        const offenders = files
            .filter((file) => !file.pathname.endsWith('/backend/src/utils/screener.ts'))
            .filter((file) => AD_UNIT.test(withoutComments(readFileSync(file, 'utf8'))));
        assert.deepStrictEqual(
            offenders.map((file) => file.pathname),
            [],
        );
    });

    it('the one ad-slot attribute is our own paid aside, outside the ranked grid (frontend/src/components/BoostSlot.astro:3-4,31)', () => {
        const holders = [
            ...sourceFiles(new URL('../', import.meta.url)),
            ...sourceFiles(new URL('../../../backend/src/', import.meta.url)),
        ]
            .filter((file) => /data-ad-slot/.test(withoutComments(readFileSync(file, 'utf8'))))
            .map((file) => file.pathname.replace(/^.*\/src\//, 'src/'));
        assert.deepStrictEqual(holders, ['src/components/BoostSlot.astro']);
        const boost = withoutComments(read('../components/BoostSlot.astro'));
        assert.match(boost, /data-ad-slot="launch-boost"/);
        assert.match(boost, /aria-label="Sponsored placement \(does not affect rank\)"/);
    });
});
