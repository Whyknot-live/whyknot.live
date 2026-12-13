/**
 * GOAL-15 year archive boards: launchedYears / archivedYearBoard /
 * archiveYearPaths / calendarYearRange in launch-boards.ts, and the source
 * guards for pages/launches/years/[year].astro.
 *
 * Year is an archive dimension, exactly as the week archive is
 * (week-archive.test.ts): it is NOT a seventh LaunchBoardKey. The six tab
 * keys and their counts stay byte-identical (Jay's six-link pick,
 * LaunchBoardTabs.astro), pinned below. Grouping is by UTC calendar year of
 * publishedAt — deliberately not the ISO week year weekKey uses: a launch on
 * 2025-12-31 and one on 2026-01-01 share ISO week 2026-W01 but belong to
 * different calendar years, and a year board must split them.
 *
 * Ordering mirrors archivedWeekBoard exactly (backing velocity desc, then
 * votes desc, then slug asc, anchored on the newest publishedAt overall), so
 * the year board introduces no second ranking rule. No yearly winner is
 * crowned: there is no weeklyWinners analogue for a year, and row 1 is
 * labelled as a ranking, never as a "winner".
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
    archivedYearBoard,
    archiveYearPaths,
    boardCounts,
    calendarYearRange,
    launchedYears,
    nextYearKey,
    type BoardLaunch,
} from './launch-boards';
import { weekKey } from './launch-events';

function launch(slug: string, publishedAt: string, extra: Partial<BoardLaunch> = {}): BoardLaunch {
    return { slug, publishedAt: new Date(publishedAt), votes: 0, comments: 0, status: 'live', ...extra };
}

/**
 * Live launches in calendar 2024, 2025 and 2026, plus a scheduled-only 2028
 * (the newest publishedAt overall, so it is also the velocity anchor, as in
 * the week fixture). The 2026 board carries a three-way velocity tie at one
 * publishedAt: equal weighted sums (10 = 10 votes, or 4 votes + 2
 * triple-weighted comments) at equal age.
 */
const FIXTURE: BoardLaunch[] = [
    launch('y24-solo', '2024-06-10T00:00:00Z', { votes: 2 }),
    launch('y25-boundary-end', '2025-12-31T23:00:00Z', { votes: 3 }),
    launch('y26-boundary-start', '2026-01-01T00:00:00Z', { votes: 4 }),
    launch('y26-tie-charlie', '2026-11-11T00:00:00Z', { votes: 10 }),
    launch('y26-tie-alpha', '2026-11-11T00:00:00Z', { votes: 4, comments: 2 }),
    launch('y26-tie-bravo', '2026-11-11T00:00:00Z', { votes: 4, comments: 2 }),
    launch('y26-old', '2026-11-09T00:00:00Z', { votes: 10 }),
    launch('y26-new-quiet', '2026-11-15T00:00:00Z', { votes: 1 }),
    launch('y26-scheduled', '2026-11-20T00:00:00Z', { votes: 1, status: 'scheduled' }),
    launch('y28-scheduled-only', '2028-01-15T00:00:00Z', { votes: 50, status: 'scheduled' }),
];

const slugs = (rows: BoardLaunch[]) => rows.map((row) => row.slug);

describe('launchedYears', () => {
    it('lists distinct live calendar years ascending, excluding scheduled-only years', () => {
        assert.deepStrictEqual(launchedYears(FIXTURE), ['2024', '2025', '2026']);
    });

    it('splits the ISO-week year boundary by calendar year, not by weekKey', () => {
        // Both launches sit in ISO week 2026-W01; the year board must still
        // put them in different years. Restoring weekKey grouping must red this.
        assert.strictEqual(weekKey(new Date('2025-12-31T23:00:00Z')), '2026-W01');
        assert.strictEqual(weekKey(new Date('2026-01-01T00:00:00Z')), '2026-W01');
        assert.deepStrictEqual(slugs(archivedYearBoard(FIXTURE, '2025')), ['y25-boundary-end']);
        assert.ok(slugs(archivedYearBoard(FIXTURE, '2026')).includes('y26-boundary-start'));
    });

    it('is empty for an empty or all-scheduled catalogue', () => {
        assert.deepStrictEqual(launchedYears([]), []);
        assert.deepStrictEqual(launchedYears([launch('s1', '2028-01-15T00:00:00Z', { status: 'scheduled' })]), []);
    });
});

describe('archivedYearBoard', () => {
    it('orders by velocity desc, then votes desc, then slug asc (the week-archive rule)', () => {
        assert.deepStrictEqual(slugs(archivedYearBoard(FIXTURE, '2026')), [
            'y26-tie-charlie',
            'y26-tie-alpha',
            'y26-tie-bravo',
            'y26-old',
            'y26-boundary-start',
            'y26-new-quiet',
        ]);
    });

    it('excludes scheduled launches from the board', () => {
        assert.ok(!slugs(archivedYearBoard(FIXTURE, '2026')).includes('y26-scheduled'));
        assert.deepStrictEqual(slugs(archivedYearBoard(FIXTURE, '2024')), ['y24-solo']);
    });

    it('returns [] for an unknown, gap or scheduled-only year (the designed-empty case)', () => {
        assert.deepStrictEqual(
            archivedYearBoard(FIXTURE, '2027'),
            [],
            'a gap year with no live launch is empty, never filled',
        );
        assert.deepStrictEqual(archivedYearBoard(FIXTURE, '2028'), [], 'a scheduled-only year holds no board');
        assert.deepStrictEqual(archivedYearBoard(FIXTURE, '1999'), []);
    });
});

describe('archiveYearPaths and nextYearKey', () => {
    const fixedNow = Date.parse('2026-12-12T15:00:00.000Z');

    it('nextYearKey is the calendar year after the current one, boundary included', () => {
        assert.strictEqual(nextYearKey(fixedNow), '2027');
        assert.strictEqual(nextYearKey(Date.parse('2026-12-31T23:59:59.999Z')), '2027');
        assert.strictEqual(nextYearKey(Date.parse('2027-01-01T00:00:00.000Z')), '2028');
    });

    it('generates launched years plus exactly the next year, deduped and sorted', () => {
        assert.deepStrictEqual(archiveYearPaths(FIXTURE, fixedNow), ['2024', '2025', '2026', '2027']);
        assert.deepStrictEqual(
            archiveYearPaths([], fixedNow),
            ['2027'],
            'even an empty library generates the designed-empty next-year page',
        );
        assert.deepStrictEqual(
            archiveYearPaths([launch('next-live', '2027-03-01T10:00:00.000Z')], fixedNow),
            ['2027'],
            'no duplicate when a live launch already sits in the next year',
        );
    });

    it('never enumerates gap years between launched years (honest 404, never fiction)', () => {
        const gapped = [launch('g24', '2024-05-01T10:00:00.000Z'), launch('g26', '2026-05-01T10:00:00.000Z')];
        assert.deepStrictEqual(archiveYearPaths(gapped, fixedNow), ['2024', '2026', '2027']);
        assert.ok(
            !archiveYearPaths(gapped, fixedNow).includes('2025'),
            '2025 had no launch: listing it would invent a board',
        );
    });
});

describe('calendarYearRange', () => {
    it('runs 1 Jan to 31 Dec of the calendar year (UTC)', () => {
        const { from, to } = calendarYearRange('2026');
        assert.strictEqual(from.toISOString(), '2026-01-01T00:00:00.000Z');
        assert.strictEqual(to.toISOString(), '2026-12-31T00:00:00.000Z');
        assert.strictEqual(from.getUTCDay(), 4); // Thursday
        assert.strictEqual(to.getUTCDay(), 4);
    });

    it('refuses a malformed year key', () => {
        assert.throws(() => calendarYearRange('2026-W01'), /Invalid calendar year/);
        assert.throws(() => calendarYearRange('26'), /Invalid calendar year/);
        assert.throws(() => calendarYearRange('abcd'), /Invalid calendar year/);
    });
});

describe('the six board keys and counts are untouched by the year archive', () => {
    it('boardCounts still returns exactly the six tab keys, no seventh year key', () => {
        assert.deepStrictEqual(
            Object.keys(boardCounts(FIXTURE)).sort(),
            ['month', 'rising', 'today', 'upcoming', 'week', 'winners'],
            'year is an archive dimension like the week archive, not a new tab board',
        );
    });
});

describe('the year archive page source', () => {
    const src = readFileSync(new URL('../pages/launches/years/[year].astro', import.meta.url), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');

    it('builds static paths from archiveYearPaths off one raw launch list', () => {
        assert.match(src, /archiveYearPaths\(launches\)/);
        assert.match(src, /archivedYearBoard\(launches, year\)/);
        assert.strictEqual(
            (src.match(/getFlatLaunches\(/g) ?? []).length,
            1,
            'the page reads the raw launch list exactly once',
        );
    });

    it('holds no private board filter and never re-sorts the board', () => {
        for (const filter of [/isIn30dWindow\(/, /isUpcoming\(/, /weeklyWinners\(/, /launchDayBounds\(/, /weekKey\(/]) {
            assert.doesNotMatch(
                src,
                filter,
                `years/[year] must not own ${filter.source}: launch-boards owns every board filter`,
            );
        }
        assert.doesNotMatch(src, /\.sort\(/, 'the module orders the archive board; the page renders it as-is');
        assert.doesNotMatch(src, /2026|2027/, 'no fabricated year is hardcoded in the page');
    });

    it('renders ranked rows and the prev/next pager, with no tab bar and no yearly winner claim', () => {
        assert.match(src, /<LaunchRow launch=\{launch\} rank=\{index \+ 1\} \/>/);
        assert.match(src, /href=\{`\/launches\/years\/\$\{prev\}`\}/);
        assert.match(src, /href=\{`\/launches\/years\/\$\{next\}`\}/);
        assert.match(src, /aria-label=\{`Previous year \$\{prev\}`\}/);
        assert.match(src, /aria-label=\{`Next year \$\{next\}`\}/);
        assert.doesNotMatch(src, /<LaunchBoardTabs/, 'a NON_BOARD archive page: no tab is marked current by a lie');
        assert.doesNotMatch(src, /year(?:ly)? winner/i, 'no yearly winner is crowned: no such rule exists');
        assert.doesNotMatch(src, /winner:/i, 'row 1 is never labelled a winner');
    });

    it('renders the designed empty state for a year with no launches', () => {
        assert.match(src, /board\.length > 0 \?/, 'rows branch is gated on rows existing');
        assert.match(src, /<EmptyState/, 'an empty generated year renders the designed state, not a bare list');
        assert.match(
            src,
            /Nothing scheduled yet/,
            'empty copy states the fact before the CTA (the week-archive wording)',
        );
    });

    it('carries no BoardStatFrame or BoardRail (archive pages carry neither; board-frame pins the frame to today+week)', () => {
        assert.doesNotMatch(src, /BoardStatFrame/);
        assert.doesNotMatch(src, /BoardRail/);
    });

    it('the sitemap never enumerates year-archive URLs, so the next year stays out by construction', () => {
        const sitemap = readFileSync(new URL('./sitemap-pages.ts', import.meta.url), 'utf8');
        assert.doesNotMatch(sitemap, /archiveYearPaths|nextYearKey/, 'sitemap does not read the far-future helper');
        assert.doesNotMatch(sitemap, /\/launches\/years\/\$\{/, 'no year-archive URL template in the sitemap source');
    });
});
