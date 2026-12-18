/**
 * GOAL-15 week archive boards: launchedWeeks / archivedWeekBoard / isoWeekRange in
 * launch-boards.ts, and the source guards for pages/launches/week/[week].astro.
 *
 * The archive board's #1 must be the same launch weeklyWinners crowns for that week,
 * so the ordering below mirrors weeklyWinners exactly (velocity desc, votes desc,
 * slug asc) instead of reusing rankedBoard's tie-break-free sort.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { archivedWeekBoard, isoWeekRange, launchedWeeks, type BoardLaunch } from './launch-boards';
import { weekKey, weeklyWinners } from './launch-events';
import { readSource, stripAstroComments } from './guard-helpers';

function launch(slug: string, publishedAt: string, extra: Partial<BoardLaunch> = {}): BoardLaunch {
    return { slug, publishedAt: new Date(publishedAt), votes: 0, comments: 0, status: 'live', ...extra };
}

/**
 * Three live ISO weeks (2026-W45/W46/W47) plus a scheduled-only week (W48).
 * Anchor for every velocity below is the newest publishedAt overall: 2026-11-25.
 * W46 carries a three-way velocity tie at one publishedAt: equal weighted sums
 * (10 = 10 votes, or 4 votes + 2 triple-weighted comments) at equal age.
 */
const FIXTURE: BoardLaunch[] = [
    launch('w45-solo', '2026-11-03T00:00:00Z', { votes: 2 }),
    launch('w46-tie-charlie', '2026-11-11T00:00:00Z', { votes: 10 }),
    launch('w46-tie-alpha', '2026-11-11T00:00:00Z', { votes: 4, comments: 2 }),
    launch('w46-tie-bravo', '2026-11-11T00:00:00Z', { votes: 4, comments: 2 }),
    launch('w46-old', '2026-11-09T00:00:00Z', { votes: 10 }),
    launch('w46-new-quiet', '2026-11-15T00:00:00Z', { votes: 1 }),
    launch('w47-anchor', '2026-11-22T00:00:00Z', { votes: 3 }),
    launch('w47-scheduled', '2026-11-20T00:00:00Z', { votes: 1, status: 'scheduled' }),
    launch('w48-scheduled-only', '2026-11-25T00:00:00Z', { votes: 50, status: 'scheduled' }),
];

const slugs = (rows: BoardLaunch[]) => rows.map((row) => row.slug);

describe('launchedWeeks', () => {
    it('lists distinct live ISO weeks ascending, excluding scheduled-only weeks', () => {
        assert.deepStrictEqual(launchedWeeks(FIXTURE), ['2026-W45', '2026-W46', '2026-W47']);
    });

    it('is empty for an empty or all-scheduled catalogue', () => {
        assert.deepStrictEqual(launchedWeeks([]), []);
        assert.deepStrictEqual(launchedWeeks([launch('s1', '2026-11-25T00:00:00Z', { status: 'scheduled' })]), []);
    });
});

describe('archivedWeekBoard', () => {
    it('orders by velocity desc, then votes desc, then slug asc', () => {
        assert.deepStrictEqual(slugs(archivedWeekBoard(FIXTURE, '2026-W46')), [
            'w46-tie-charlie',
            'w46-tie-alpha',
            'w46-tie-bravo',
            'w46-old',
            'w46-new-quiet',
        ]);
    });

    it('puts the weeklyWinners winner first for the same week (cross-assert)', () => {
        const winners = weeklyWinners(FIXTURE);
        for (const week of ['2026-W45', '2026-W46', '2026-W47']) {
            const board = archivedWeekBoard(FIXTURE, week);
            assert.strictEqual(
                board[0].slug,
                winners.get(week)?.slug,
                `${week}: archive #1 must equal the weeklyWinners winner`,
            );
        }
    });

    it('excludes scheduled launches from the board', () => {
        assert.deepStrictEqual(slugs(archivedWeekBoard(FIXTURE, '2026-W47')), ['w47-anchor']);
    });

    it('returns [] for an unknown or scheduled-only week', () => {
        assert.deepStrictEqual(archivedWeekBoard(FIXTURE, '2026-W48'), []);
        assert.deepStrictEqual(archivedWeekBoard(FIXTURE, '1999-W01'), []);
    });
});

describe('isoWeekRange', () => {
    it('2026-W01 belongs Mon 2025-12-29 to Sun 2026-01-04 (UTC)', () => {
        const { from, to } = isoWeekRange('2026-W01');
        assert.strictEqual(from.toISOString(), '2025-12-29T00:00:00.000Z');
        assert.strictEqual(to.toISOString(), '2026-01-04T00:00:00.000Z');
    });

    it('a mid-year week runs Monday to Sunday', () => {
        const { from, to } = isoWeekRange('2026-W46');
        assert.strictEqual(from.toISOString(), '2026-11-09T00:00:00.000Z');
        assert.strictEqual(to.toISOString(), '2026-11-15T00:00:00.000Z');
        assert.strictEqual(from.getUTCDay(), 1);
        assert.strictEqual(to.getUTCDay(), 0);
    });

    it('round-trips through weekKey at both ends, including 53-week years', () => {
        for (const week of ['2020-W01', '2020-W53', '2026-W01', '2026-W25', '2026-W46', '2026-W53']) {
            const { from, to } = isoWeekRange(week);
            assert.strictEqual(weekKey(from), week, `${week}: Monday keys back to the same week`);
            assert.strictEqual(weekKey(to), week, `${week}: Sunday keys back to the same week`);
            assert.strictEqual(
                to.valueOf() - from.valueOf(),
                6 * 24 * 60 * 60 * 1000,
                `${week}: exactly six days apart`,
            );
        }
    });

    it('refuses a malformed week key', () => {
        assert.throws(() => isoWeekRange('2026-46'), /Invalid ISO week/);
        assert.throws(() => isoWeekRange('W46-2026'), /Invalid ISO week/);
    });
});

describe('the week archive page source', () => {
    const src = readSource(import.meta.url, '../pages/launches/week/[week].astro');

    const buildsWeekArchiveFromModule = (source: string): boolean => {
        const clean = stripAstroComments(source);
        return (
            /archiveWeekPaths\(launches\)/.test(clean) &&
            /archivedWeekBoard\(launches, week\)/.test(clean) &&
            (clean.match(/getFlatLaunches\(/g) ?? []).length === 1 &&
            ![/isIn30dWindow\(/, /isUpcoming\(/, /weeklyWinners\(/, /launchDayBounds\(/, /\.sort\(/].some((re) =>
                re.test(clean),
            )
        );
    };

    const rendersWeekArchiveChrome = (source: string): boolean => {
        const clean = stripAstroComments(source);
        return (
            /<LaunchRow launch=\{launch\} rank=\{index \+ 1\} \/>/.test(clean) &&
            /href=\{`\/launches\/winners\/\$\{week\}`\}/.test(clean) &&
            /href=\{`\/launches\/week\/\$\{prev\}`\}/.test(clean) &&
            /href=\{`\/launches\/week\/\$\{next\}`\}/.test(clean) &&
            /aria-label=\{`Previous week \$\{prev\}`\}/.test(clean) &&
            /aria-label=\{`Next week \$\{next\}`\}/.test(clean)
        );
    };

    it('builds static paths from archiveWeekPaths off one raw launch list without private sorting', () => {
        assert.strictEqual(buildsWeekArchiveFromModule(src), true);
    });

    it('negative control: re-sorting the archive board in the page fails the guard', () => {
        assert.strictEqual(buildsWeekArchiveFromModule(`${src}\nconst x = board.sort((a, b) => 0);`), false);
    });

    it('renders ranked rows, the winner link, and the prev/next pager', () => {
        assert.strictEqual(rendersWeekArchiveChrome(src), true);
    });

    it('negative control: dropping the winner link fails the week archive chrome guard', () => {
        assert.strictEqual(
            rendersWeekArchiveChrome(src.replace('/launches/winners/${week}', '/launches/winners')),
            false,
        );
    });
});
