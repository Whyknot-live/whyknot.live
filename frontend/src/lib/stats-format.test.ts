import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { dailyViewsSeries, formatCount, isReadableCount, readAtLabel } from './stats-format';

describe('formatCount', () => {
    it('groups a count the same way for every reader', () => {
        // One locale, not the reader's: two screenshots of one page must show the same digits.
        assert.strictEqual(formatCount(1204), '1,204');
        assert.strictEqual(formatCount(0), '0');
        assert.strictEqual(formatCount(12), '12');
    });

    it('never shortens a count into a claim it cannot support', () => {
        // "1.2k" is not a count. The number is either exact or it is a dash.
        assert.strictEqual(formatCount(1234).includes('k'), false);
        assert.strictEqual(formatCount(1234567), '12,34,567');
    });

    it('refuses a value that is not a real count', () => {
        for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, -0.5]) {
            assert.strictEqual(formatCount(bad), '—', `expected a dash for ${bad}`);
        }
    });

    it('does not round a fractional value into a whole count silently', () => {
        assert.strictEqual(formatCount(3.9), '3');
    });
});

describe('a figure that is not a real count is a failed read', () => {
    it('accepts a real count, zero included', () => {
        for (const good of [0, 1, 12, 1204]) {
            assert.strictEqual(isReadableCount(good), true, `${good} is a real count`);
        }
    });

    it('rejects a missing, non-finite or negative figure', () => {
        // The payload from /stats can arrive without `views`, or with a NaN or an infinity. Each
        // used to reach formatCount, draw a bare dash and fire no note at all (review F7).
        const bad: unknown[] = [
            undefined,
            null,
            Number.NaN,
            Number.POSITIVE_INFINITY,
            Number.NEGATIVE_INFINITY,
            -1,
            '12',
        ];
        for (const value of bad) {
            assert.strictEqual(isReadableCount(value), false, `${String(value)} is not a real count`);
        }
    });

    it('treats a payload missing views as a failed read, not a silent dash', () => {
        const keys = ['launches', 'sites', 'votes', 'claims', 'views'] as const;
        const withoutViews: Record<string, unknown> = { launches: 0, sites: 0, votes: 0, claims: 0 };
        assert.strictEqual(
            keys.every((key) => isReadableCount(withoutViews[key])),
            false,
            'a payload with no views must not read as five honest figures',
        );
        const withViewsZero: Record<string, unknown> = { ...withoutViews, views: 0 };
        assert.strictEqual(
            keys.every((key) => isReadableCount(withViewsZero[key])),
            true,
            'views: 0 is a real reading',
        );
    });
});

describe('readAtLabel', () => {
    const now = new Date('2026-12-04T18:00:00.000Z');

    it('says "today" for a read from the same UTC day', () => {
        assert.strictEqual(readAtLabel('2026-12-04T09:15:00.000Z', now), 'Counted today.');
    });

    it('shows the date when the read is from an earlier day', () => {
        // A build three days old must not read as today's number.
        assert.strictEqual(readAtLabel('2026-12-01T09:15:00.000Z', now), 'Counted on 2026-12-01.');
    });

    it('falls back to a plain sentence when the timestamp is missing or unparseable', () => {
        assert.strictEqual(readAtLabel(undefined, now), 'Counted just now.');
        assert.strictEqual(readAtLabel('not-a-date', now), 'Counted just now.');
    });
});

describe('the page reads its numbers from the API, never from the build', () => {
    const page = readFileSync(new URL('../pages/stats.astro', import.meta.url), 'utf8');

    it('fetches /api/stats with no cache, so a stale page cannot pass as current', () => {
        assert.match(page, /fetch\(`\$\{getApiBaseUrl\(\)\}\/api\/stats`/);
        assert.match(page, /cache: 'no-store'/);
    });

    it('negative control: the suffix-less /stats path (J-21 production 404) fails', () => {
        assert.doesNotMatch(
            page,
            /fetch\(`\$\{getApiBaseUrl\(\)\}\/stats`/,
            'page must not fetch the bare /stats path',
        );
        assert.strictEqual(
            /fetch\(`\$\{getApiBaseUrl\(\)\}\/api\/stats`/.test('await fetch(`${getApiBaseUrl()}/stats`,'),
            false,
            'the bare-path fixture fails the /api/stats pin',
        );
    });

    it('never falls back to zeros when the read fails', () => {
        // Zero is a real reading on a fresh store; showing it after a failure would be a lie.
        const catchBlock = page.slice(page.indexOf('} catch {'));
        assert.strictEqual(/formatCount\(\s*0\s*\)/.test(catchBlock), false);
        // The failure path unhides the error paragraph, declared once in the markup. Asserted as
        // the unhide plus the declaration rather than the bare id inside the catch, so this bites
        // on the behaviour and not on where the string happens to sit.
        assert.match(page, /id="stats-error"/);
        assert.match(catchBlock, /error\.hidden\s*=\s*false/);
    });

    it('gives the error sentence its own live region, like the board frame', () => {
        // The catch empties the read-at status line, so role=status on that line alone
        // announces nothing on a failed read. The error paragraph carries its own
        // (BoardStatFrame precedent: board-frame.test.ts, board-stats-error).
        assert.match(page, /id="stats-error"[^>]*role="status"/, 'error sentence carries its own live region');
    });

    it('error state is a compact centred panel with a working Try again (B8)', () => {
        // SCR-44: the error sentence alone was the whole page face (~70% dead
        // void, no way forward). The panel carries the button; the button is a
        // real <button>, wired below to the same loadStats fetcher.
        assert.match(
            page,
            /id="stats-error"[^>]*class="stats-error-panel"[^>]*hidden/,
            'error ships as a hidden panel',
        );
        const panelAt = page.indexOf('id="stats-error"');
        const panelEnd = page.indexOf('</div>', panelAt);
        assert.ok(panelEnd > panelAt, 'error panel closes');
        const panel = page.slice(panelAt, panelEnd);
        assert.match(
            panel,
            /<button[^>]*type="button"[^>]*id="stats-retry"/,
            'retry is a button inside the error panel',
        );
        assert.match(panel, /Try again/, 'retry is labelled Try again');
        assert.match(panel, /The numbers could not be read just now/, 'honest error copy is kept verbatim');
        assert.doesNotMatch(panel, /<a\s[^>]*href=/, 'retry is not a reload-only anchor');
        const rule = page.slice(page.indexOf('.stats-error-panel'));
        assert.match(rule, /text-align:\s*center/, 'panel copy is centred, not a stranded left note');
        assert.match(rule, /margin:[^;]*auto/, 'panel is bounded and centred horizontally (no dead void face)');
        assert.match(rule, /max-width:/, 'panel width is bounded');
    });

    it('Try again re-invokes the real fetcher, and the retry start returns to honest pending (B8)', () => {
        assert.match(page, /getElementById\('stats-retry'\)/, 'script finds the retry button');
        assert.match(
            page,
            /addEventListener\('click',\s*\(\)\s*=>\s*\{\s*void loadStats\(\);\s*\}\)/,
            'click re-invokes loadStats (same fetcher, not a fake button)',
        );
        // Retry start (inside loadStats, before the fetch): error leaves and
        // the reading line returns, so a slow retry never shows error+pending
        // at once and never passes the old failure off as current.
        const loadAt = page.indexOf('async function loadStats()');
        const fetchAt = page.indexOf('fetch(`${getApiBaseUrl()}/api/stats`', loadAt);
        const prologue = page.slice(loadAt, fetchAt);
        assert.match(prologue, /error\.hidden\s*=\s*true/, 'retry start hides the error panel before fetching');
        assert.match(
            prologue,
            /readAt\.textContent\s*=\s*'Reading the numbers…'/,
            'retry start restores the reading line',
        );
        // Success path clears any stale panel state explicitly.
        assert.match(
            page,
            /if \(error instanceof HTMLElement\) error\.hidden = true;/,
            'success hides the error panel',
        );
    });

    it('negative control: a dead retry button (no fetcher wiring) fails the B8 pin', () => {
        const fixture = '<button type="button" id="stats-retry">Try again</button>';
        assert.doesNotMatch(
            fixture,
            /addEventListener\('click',\s*\(\)\s*=>\s*\{\s*void loadStats\(\);\s*\}\)/,
            'markup alone never satisfies the wiring pin',
        );
        assert.strictEqual(
            /<a[^>]*href="\/stats"/.test('<a href="/stats">Try again</a>'),
            true,
            'an anchor fixture is reload-only, so the panel pin rejects it',
        );
    });

    it('fails the read on a missing or non-finite figure, instead of leaving a bare dash', () => {
        // A payload without `views` (or with a NaN) used to render an em dash and stop there:
        // allZero was false because undefined !== 0, so neither note fired (review F7, 5 Dec 2026).
        assert.match(page, /isReadableCount/, 'the page must ask whether each figure is a count');
        // Every figure is checked before any is drawn, so the error sentence shows rather than a
        // partial grid. The guard must sit before the drawing loop.
        const guard = page.indexOf('isReadableCount');
        const draw = page.indexOf('cell.textContent = formatCount');
        assert.ok(guard > 0 && draw > 0 && guard < draw, 'the guard must run before any figure is drawn');
        assert.match(page, /throw new Error\('not a count'\)/);
    });
});

// Sparkline series (decider #10 pick A): honest daily counts or no sparkline at all.
describe('dailyViewsSeries', () => {
    it('keeps a real series of daily counts', () => {
        assert.deepStrictEqual(dailyViewsSeries([0, 3, 3, 10]), [0, 3, 3, 10]);
    });

    it('refuses fewer than two points rather than drawing a dot pretending to be a trend', () => {
        assert.strictEqual(dailyViewsSeries([5]), null);
        assert.strictEqual(dailyViewsSeries([]), null);
    });

    it('refuses malformed series instead of plotting them', () => {
        assert.strictEqual(dailyViewsSeries([1, -1]), null);
        assert.strictEqual(dailyViewsSeries([1, Number.NaN]), null);
        assert.strictEqual(dailyViewsSeries('nope'), null);
        assert.strictEqual(dailyViewsSeries(undefined), null);
    });

    it('negative control: the demo-only invented values are data-shaped, so the wiring pin lives in board-frame (consumes viewsByDay, never constants)', () => {
        assert.deepStrictEqual(dailyViewsSeries([82, 84, 83, 87, 89, 91]), [82, 84, 83, 87, 89, 91]);
    });
});
