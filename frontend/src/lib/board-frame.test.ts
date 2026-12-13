import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';

// REVERSE-ENGINEER §10 step 3 (11 Dec 2026), board-frame slice: a stat frame on the
// launch boards fed by the existing first-party GET /stats totals, and aligned dual
// counters. The week-window chip was static while the board window was trailing-7-days
// anchored on the newest launch (no honest close); decider ruling #6a (12 Dec 2026)
// re-anchored the week board on the wall-clock calendar week, so the pill is now a
// live 1s countdown to the real close — next Monday 00:00 UTC, rendered at build as
// data-target. Source guards, house pattern.

const root = new URL('../', import.meta.url);
const read = (rel: string) => (existsSync(new URL(rel, root)) ? readFileSync(new URL(rel, root), 'utf8') : '');

const frame = read('components/BoardStatFrame.astro');
const today = read('pages/launches/index.astro');
const week = read('pages/launches/week.astro');
const primitives = read('styles/components/primitives.css');
const globalCss = read('styles/global.css');

const rule = (source: string, selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = source.match(new RegExp(`(?:^|\\n)[ \\t]*${escaped}[^{]*\\{([^}]*)\\}`));
    assert.ok(match, `${selector} rule exists`);
    return match![1];
};

describe('board stat frame (§10 step 3)', () => {
    it('exists and renders exactly once on the today and week boards', () => {
        assert.ok(frame.length > 0, 'BoardStatFrame.astro exists');
        for (const [name, page] of [
            ['today', today],
            ['week', week],
        ] as const) {
            assert.match(page, /import BoardStatFrame from/, `${name} board imports the frame`);
            assert.strictEqual(
                (page.match(/<BoardStatFrame \/>/g) ?? []).length,
                1,
                `${name} board renders the frame once`,
            );
        }
    });

    it('ships hidden grid + hidden error, a status read-at line and a noscript note', () => {
        assert.match(frame, /class="board-stats-grid" id="board-stats-grid" hidden/);
        assert.match(frame, /id="board-stats-error"[^>]*hidden/);
        assert.match(frame, /id="board-stats-error"[^>]*role="status"/, 'error sentence carries its own live region');
        assert.match(frame, /id="board-stats-readat"[^>]*role="status"/);
        assert.match(frame, /<noscript>/);
    });

    it('labels the figures as site totals with the three board counts, read not written', () => {
        assert.match(frame, /Site totals/);
        for (const key of ['launches', 'votes', 'views']) {
            assert.match(
                frame,
                new RegExp(`data-board-stat="${key}">(\\s*—\\s*<)`),
                `${key} cell ships a dash, filled by script`,
            );
        }
        assert.match(frame, /Launches live/);
        assert.match(frame, /Maker votes cast/);
        assert.match(frame, /Page views/);
        assert.match(frame, /href="\/stats"/, 'the full figures live on /stats');
        assert.strictEqual(/this week/i.test(frame), false, 'lifetime totals never claim to be week totals');
    });

    it('reads GET /api/stats with no cache and a timeout, like /stats itself', () => {
        assert.match(frame, /fetch\(`\$\{getApiBaseUrl\(\)\}\/api\/stats`/);
        assert.match(frame, /cache:\s*'no-store'/);
        assert.match(frame, /AbortSignal\.timeout\(10000\)/);
    });

    it('negative control: the suffix-less /stats path (J-21 production 404) fails', () => {
        // PUBLIC_API_BASE_URL is suffix-less (render.yaml) and the backend mounts
        // the stats router under /api, so `${base}/stats` 404s in production.
        // A fetcher with the bare path must fail this guard.
        const bare = 'await fetch(`${getApiBaseUrl()}/stats`, {';
        assert.doesNotMatch(
            frame,
            /fetch\(`\$\{getApiBaseUrl\(\)\}\/stats`/,
            'frame must not fetch the bare /stats path',
        );
        assert.strictEqual(
            /fetch\(`\$\{getApiBaseUrl\(\)\}\/api\/stats`/.test(bare),
            false,
            'the bare-path fixture fails the /api/stats pin',
        );
    });

    it('paints nothing until every displayed figure is a readable count', () => {
        const gate = frame.indexOf('isReadableCount(stats[key])');
        const paint = frame.indexOf('formatCount(stats[key])');
        const reveal = frame.indexOf('grid.hidden = false');
        assert.ok(gate > -1, 'the readability gate exists');
        assert.ok(paint > gate, 'counts are formatted only after the gate');
        assert.ok(reveal > paint, 'the grid is revealed only after every cell is painted');
        assert.match(
            frame,
            /keys\.every\(\(key\) => isReadableCount\(stats\[key\]\)\)/,
            'every shown figure gates the paint (not some)',
        );
        assert.match(frame, /const keys = \['launches', 'votes', 'views'\] as const/);
    });

    it('fails honestly: error sentence, no fallback zeros, grid stays hidden', () => {
        const caught = frame.slice(frame.indexOf('} catch {'));
        assert.ok(caught.length > 0, 'a catch branch exists');
        assert.match(caught, /error\.hidden = false/);
        assert.match(caught, /readAt\.textContent = ''/);
        assert.doesNotMatch(caught, /\|\|\s*0/, 'no || 0 fallback in the catch');
        assert.doesNotMatch(caught, /textContent\s*=\s*['"](?:0|—|–|-)/, 'catch assigns no zero/dash figure');
        assert.doesNotMatch(frame, /\?\?\s*0/, 'no invented zero fallback anywhere');
    });

    it('pending is honest (J-23): the error sentence can only appear from the catch, never during load', () => {
        // Slow-stub probe (6s delay, past the 3000ms BundleFallback tripwire):
        // alive flag set pre-DCL, skeleton visible + readat "Reading…" throughout
        // the pending window, error stays hidden until the fetch settles. The
        // tripwire checks the alive flag, not fetch progress, so a slow fetch
        // can never trip it. Pin that shape in source:
        const unhides = [...frame.matchAll(/error\.hidden\s*=\s*false/g)];
        assert.strictEqual(unhides.length, 1, 'exactly one place unhides the error sentence');
        const catchAt = frame.indexOf('} catch {');
        assert.ok(
            unhides[0].index > catchAt,
            'the sole error unhide sits inside the catch (real failure / 10s timeout abort only)',
        );
        assert.match(frame, /id="board-stats-error"[^>]*hidden/, 'error ships hidden');
        assert.match(
            frame,
            /id="board-stats-skeleton">\s*<KnotSkeleton/,
            'skeleton ships visible for the pending window',
        );
    });

    it('negative control: an error unhide outside the catch fails the pending check', () => {
        const fixture = 'if (error) error.hidden = false;\n} catch { error.hidden = false }';
        const catchAt = fixture.indexOf('} catch {');
        const first = fixture.indexOf('error.hidden = false');
        assert.ok(first < catchAt, 'the fixture unhides during pending, so the J-23 pin above rejects it');
        assert.strictEqual(
            (fixture.match(/error\.hidden\s*=\s*false/g) ?? []).length,
            2,
            'two unhides fail the exactly-one pin',
        );
    });

    it('sparkline paints only from the served viewsByDay series, inside the success path (pick A)', () => {
        assert.match(frame, /id="board-stats-spark"/, 'sparkline host ships in the frame');
        assert.match(frame, /dailyViewsSeries\(body\.stats\.viewsByDay\)/, 'points come from the payload series');
        assert.match(
            frame,
            /aria-label="Daily page views, last 14 days"/,
            'text alternative names the daily series honestly (no hourly claim)',
        );
        const reveal = frame.indexOf('grid.hidden = false');
        const spark = frame.indexOf('dailyViewsSeries(body.stats.viewsByDay)');
        assert.ok(
            spark > -1 && spark > reveal,
            'sparkline paints only after the grid reveals (success path, never pending/error)',
        );
        assert.doesNotMatch(frame, /\[82, ?84, ?83/, 'no demo constants in the board frame');
    });

    it('negative control: a frame painting constants fails the series pin', () => {
        const fixture = `const pts = sparklinePoints([82, 84, 83, 87, 89, 91])`;
        assert.doesNotMatch(fixture, /dailyViewsSeries\(body\.stats\.viewsByDay\)/);
    });

    // B8 (M5): the error sentence was a dead terminal face — no retry, forced
    // permanently by BundleFallback when the bundle never set its flag. The
    // frame now carries a working retry on both failure faces: never-loaded
    // (honest error, no figures) and stale (previously loaded figures kept,
    // labelled with their read timestamp, never old-as-fresh).
    it('ships a Try again button inside the hidden error panel, plus a hidden stale notice', () => {
        assert.match(
            frame,
            /id="board-stats-error"[^>]*class="[^"]*board-stats-notice[^"]*"[^>]*hidden/,
            'error ships as a hidden notice panel',
        );
        const errorAt = frame.indexOf('id="board-stats-error"');
        const errorEnd = frame.indexOf('</div>', errorAt);
        assert.ok(errorEnd > errorAt, 'error panel closes');
        const errorPanel = frame.slice(errorAt, errorEnd);
        assert.match(
            errorPanel,
            /<button[^>]*type="button"[^>]*class="[^"]*board-stats-retry/,
            'error panel carries the retry button',
        );
        assert.match(errorPanel, /Try again/, 'retry is labelled Try again');
        assert.match(errorPanel, /The totals could not be read just now/, 'honest error copy is kept verbatim');
        assert.match(frame, /id="board-stats-stale"[^>]*hidden/, 'stale notice ships hidden');
        assert.match(frame, /id="board-stats-stale"[^>]*role="status"/, 'stale notice is its own live region');
        assert.match(frame, /id="board-stats-stale-text"/, 'stale notice has a text span the catch can timestamp');
        const staleAt = frame.indexOf('id="board-stats-stale"');
        const staleEnd = frame.indexOf('</p>', staleAt);
        assert.match(
            frame.slice(staleAt, staleEnd),
            /board-stats-retry/,
            'stale notice carries a retry too (never a dead stale face)',
        );
    });

    it('wires every retry button to re-invoke loadBoardStats, with a dead-bundle reload guard (B8)', () => {
        assert.match(frame, /querySelectorAll\('\.board-stats-retry'\)/, 'script collects both retry buttons');
        assert.match(
            frame,
            /addEventListener\('click',\s*\(\)\s*=>\s*\{\s*void loadBoardStats\(\);\s*\}\)/,
            'click re-invokes the real fetcher (not a fake button)',
        );
        // BundleFallback forced path: if the bundle never ran, no listener was
        // ever attached and a plain button would be dead. Each button therefore
        // reloads inline ONLY when the alive flag is unset; on the healthy path
        // the flag is set pre-DCL and the bundled listener refetches instead.
        const buttons = [...frame.matchAll(/<button[^>]*board-stats-retry[^>]*>/g)].map((m) => m[0]);
        assert.strictEqual(buttons.length, 2, 'error and stale buttons both ship');
        for (const button of buttons) {
            assert.match(
                button,
                /onclick="if \(!window\.wkBoardStatsAlive\) location\.reload\(\)"/,
                'dead-bundle guard: reload only when the bundle never set its flag',
            );
        }
    });

    it('negative control: a button with only bundled wiring (no dead-bundle guard) fails the B8 pin', () => {
        const fixture = '<button type="button" class="board-stats-retry">Try again</button>';
        assert.doesNotMatch(
            fixture,
            /onclick="if \(!window\.wkBoardStatsAlive\) location\.reload\(\)"/,
            'the fixture would be dead on the BundleFallback forced path',
        );
    });

    it('stale path keeps loaded figures + timestamp labelled stale; never-loaded path keeps the honest error (B8/J-23)', () => {
        const caught = frame.slice(frame.indexOf('} catch {'));
        assert.match(frame, /let hasLoaded = false/, 'loaded state is tracked across attempts');
        assert.match(frame, /lastReadAtLabel/, 'the last honest read timestamp is remembered');
        // Success settles both: timestamp stored, figures marked loaded.
        const okAt = frame.indexOf('hasLoaded = true');
        assert.ok(okAt > -1, 'success marks figures loaded');
        assert.match(
            frame.slice(okAt, okAt + 400),
            /lastReadAtLabel\s*=\s*readAtLabel\(body\.readAt\)/,
            'success stores the read-at label for the stale face',
        );
        // Catch branches on hasLoaded FIRST: stale keeps figures + timestamp,
        // labelled stale, and invents nothing; the never-loaded branch is the
        // only one that clears readAt / unhides the error (J-23: exactly one
        // error unhide, still inside the catch — pinned above too).
        const branchAt = caught.indexOf('if (hasLoaded)');
        assert.ok(branchAt > -1, 'catch branches on previously loaded figures');
        assert.match(
            caught.slice(branchAt),
            /stale\.hidden\s*=\s*false/,
            'stale branch shows the labelled stale notice',
        );
        assert.match(
            caught.slice(branchAt),
            /Showing the last totals we could read/,
            'stale copy names the figures as last-read, never current',
        );
        assert.match(caught, /lastReadAtLabel\.replace/, 'stale copy carries the remembered timestamp');
        assert.ok(
            caught.indexOf("readAt.textContent = ''") > branchAt,
            'readAt is cleared only in the never-loaded branch, after the stale branch',
        );
        assert.doesNotMatch(
            caught.slice(branchAt, caught.indexOf("readAt.textContent = ''")),
            /formatCount\(|textContent\s*=\s*['"`][0-9—]/,
            'stale branch invents no figure (F7: no fake zeros, no redrawn counts)',
        );
        assert.doesNotMatch(
            caught.slice(branchAt),
            /grid\.hidden\s*=\s*true/,
            'stale branch never hides the loaded figures it labels',
        );
    });

    it('retry start leaves error/stale before fetching and returns only a never-loaded frame to pending (B8)', () => {
        const loadAt = frame.indexOf('async function loadBoardStats()');
        const fetchAt = frame.indexOf('fetch(`${getApiBaseUrl()}/api/stats`', loadAt);
        const prologue = frame.slice(loadAt, fetchAt);
        assert.match(prologue, /error\.hidden\s*=\s*true/, 'retry start hides the error before fetching');
        assert.match(prologue, /stale\.hidden\s*=\s*true/, 'retry start hides the stale notice before fetching');
        assert.match(
            prologue,
            /if \(!hasLoaded\)/,
            'pending reset is gated on never-loaded (loaded figures + timestamp stay during a refetch)',
        );
        assert.match(
            prologue,
            /skeleton\.hidden\s*=\s*false/,
            'never-loaded retry shows the skeleton pending face again',
        );
        assert.match(
            prologue,
            /readAt\.textContent\s*=\s*'Reading the numbers…'/,
            'never-loaded retry restores the reading line',
        );
    });

    it('holds the F15 hidden rule: grid display comes from a class the global rule beats', () => {
        assert.match(
            globalCss,
            /\[hidden\]\s*\{\s*display:\s*none !important;/,
            'global [hidden] !important rule present',
        );
        assert.match(rule(primitives, '.board-stats-grid'), /display:\s*grid/);
    });
});

describe('live week countdown to the real Monday close', () => {
    const pillAt = week.indexOf('week-window-pill');

    /**
     * True only when the page derives its countdown target from the calendar-week
     * helper at build AND renders the ticking span. A hardcoded future date would
     * count down to a lie once the week turns, so it must fail.
     */
    const hasRealCountdown = (source: string): boolean =>
        /nextWeekStart\(Date\.now\(\)\)/.test(source) &&
        /data-target=\{closeTarget\}/.test(source) &&
        source.includes('data-week-countdown');

    it('renders under the tabs only when the board has rows', () => {
        assert.ok(pillAt > -1, 'the chip markup exists on the week board');
        const before = week.slice(Math.max(0, pillAt - 300), pillAt);
        assert.match(before, /board\.length > 0/, 'chip is guarded on rows existing (no 1970 window)');
    });

    it('states the real close: Closes Monday, target rendered from nextWeekStart(Date.now())', () => {
        const scope = week.slice(Math.max(0, pillAt - 200), pillAt + 600);
        assert.match(scope, /Closes Monday/);
        assert.match(scope, /data-target=\{closeTarget\}/);
        assert.match(scope, /data-week-countdown/);
        assert.match(week, /const closeTarget = new Date\(nextWeekStart\(Date\.now\(\)\)\)\.toISOString\(\)/);
        assert.doesNotMatch(scope, /Trailing 7 days|newest launch/);
    });

    it('ticks every second with tabular numbers and stops at zero', () => {
        assert.match(week, /setInterval\(tick, 1000\)/);
        assert.match(week, /clearInterval\(/);
        const scope = week.slice(Math.max(0, pillAt - 200), pillAt + 600);
        assert.match(
            scope,
            /font-variant-numeric:\s*tabular-nums/,
            'fixed-width digits so the tick cannot shift layout',
        );
    });

    it('negative control: a hardcoded target date fails the real-countdown check', () => {
        const fixture =
            '<p class="week-window-pill">Closes Monday <span data-week-countdown data-target="2099-01-04T00:00:00.000Z">3d 00:00:00</span></p>';
        assert.strictEqual(hasRealCountdown(fixture), false, 'the fixture has a countdown look but no derived target');
        assert.strictEqual(
            hasRealCountdown(week),
            true,
            'the real page derives its target from nextWeekStart(Date.now())',
        );
    });
});

describe('dual counters align down the board', () => {
    it('comments counter is an at-least-7rem tabular column', () => {
        const comments = rule(primitives, '.launch-comments');
        assert.match(comments, /min-width:\s*7rem/);
        assert.match(comments, /font-variant-numeric:\s*tabular-nums/);
        assert.match(comments, /var\(--font-mono\)/);
    });

    it('keeps the stats group right-aligned at row end', () => {
        assert.match(rule(primitives, '.launch-row-stats'), /justify-content:\s*flex-end/);
    });
});

describe('right rail (decider #10 option B): stacked below 1024, two-column at/above', () => {
    const layout = read('styles/components/layout.css');
    const rail = read('components/BoardRail.astro');

    const hasRailGrid = (source: string) =>
        /@media \(min-width:\s*1024px\)[\s\S]{0,400}\.board-layout\s*\{[^}]*grid-template-columns:/.test(source) &&
        /\.board-layout\s*\{[^}]*display:\s*grid/.test(source);

    it('pins the ≥1024px two-column grid with a single-column default (stacked)', () => {
        assert.strictEqual(hasRailGrid(layout), true, 'layout.css carries the rail grid + breakpoint');
    });

    it('today and week mount the rail after the rows (stacks below on narrow screens)', () => {
        for (const [name, page] of [
            ['today', today],
            ['week', week],
        ] as const) {
            assert.match(page, /<BoardRail[\s>]/, `${name} board mounts BoardRail`);
            const rowsAt = page.indexOf('<ol class="launch-rows"');
            const railAt = page.indexOf('<BoardRail');
            assert.ok(railAt > rowsAt, `${name}: rail markup follows the rows in DOM order`);
        }
    });

    it('winner card renders only when a winner exists (quiet-week NC at source level)', () => {
        assert.match(rail, /winner &&/, 'rail guards the winner card on a resolved winner');
        assert.doesNotMatch(rail, /King of the week/, 'no crown/gold treatment language (C3-taste)');
    });

    it('each slot chip names its own slot, so no identical sentence renders twice (M5/SCR-24/25)', () => {
        // SSR chip text is the literal before the availability expression; the
        // client script must prefix the same names, or hydration overwrites the
        // named SSR chips with two identical sentences again.
        const chipLabels = (src: string) =>
            [...src.matchAll(/data-slot-chip="([^"]+)">\s*([^\n<{]*)/g)].map((m) => ({
                slot: m[1],
                label: m[2].trim(),
            }));
        const distinctNamed = (src: string) => {
            const chips = chipLabels(src);
            return (
                chips.length === 2 &&
                chips[0].slot === 'launch-boost' &&
                chips[0].label.startsWith('Launch boost:') &&
                chips[1].slot === 'newsletter' &&
                chips[1].label.startsWith('Newsletter:') &&
                chips[0].label !== chips[1].label
            );
        };
        assert.strictEqual(
            distinctNamed(rail),
            true,
            'SSR chips are Launch boost / Newsletter, never the same sentence twice',
        );
        // Client paint + failure path name the slot too (each name appears in the
        // SSR chip and again in the script that overwrites it).
        assert.ok((rail.match(/Launch boost:/g) ?? []).length >= 2, 'client paint prefixes Launch boost too');
        assert.ok((rail.match(/Newsletter:/g) ?? []).length >= 2, 'client paint prefixes Newsletter too');
        assert.match(
            rail,
            /\$\{SLOT_PREFIX\[slot\]\}\s+Availability unavailable\./,
            'the failure line is slot-prefixed, not one sentence twice',
        );

        const duplicated = [
            '<p data-slot-chip="launch-boost">{sponsorSlotAvailabilityLabel({ checkoutOpen, summary: null })}</p>',
            '<p data-slot-chip="newsletter">{sponsorSlotAvailabilityLabel({ checkoutOpen, summary: null })}</p>',
        ].join('\n');
        assert.strictEqual(
            distinctNamed(duplicated),
            false,
            'negative control: the pre-M5 duplicated chips fail this pin',
        );
    });

    it('slot chips never claim open without a payload (honest unavailable path)', () => {
        assert.match(rail, /Availability unavailable/, 'failure copy exists and claims no open slots');
        assert.match(rail, /sponsorSlotAvailabilityLabel/, 'chip copy comes from the sponsor honesty helper');
        assert.doesNotMatch(rail, /open slots|spots open|available now/i, 'no invented availability copy');
    });

    it('negative control: single-column-only CSS fails the rail grid check', () => {
        const fixture = '.board-layout { display: grid; grid-template-columns: 1fr; }';
        assert.strictEqual(hasRailGrid(fixture), false);
    });
});

describe('no invented availability on the boards', () => {
    it('no sponsor-availability read or open-slot claim is added', () => {
        for (const [name, src] of [
            ['frame', frame],
            ['today', today],
            ['week', week],
        ] as const) {
            assert.doesNotMatch(src, /sponsor\/availability/, `${name}: slot availability is not read on the board`);
            assert.doesNotMatch(
                src,
                /open slots|spots open|available now/i,
                `${name}: no open-slot copy claims availability`,
            );
        }
    });
});
