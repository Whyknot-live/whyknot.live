import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// REVERSE-ENGINEER §10 step 5 (11 Dec 2026), states skeleton slice: a knot
// skeleton (character loop 1.3s, colour-pulse boxes 1.4s, indeterminate bar
// 1.1s, graded opacity, static poster under reduced motion) shown only where
// a real client fetch happens — the board stat frame and the launch-status
// shell. Decorative boxes: the caller's existing status line stays the sole
// announcer. Board render states (empty-finished / far-future / the empty-week
// 1970 eyebrow) are NOT built here — they wait on the F13 clock ruling (ASK.md).
// Source guards, house pattern.

const root = new URL('../', import.meta.url);
const read = (rel: string) => (existsSync(new URL(rel, root)) ? readFileSync(new URL(rel, root), 'utf8') : '');

const skeleton = read('components/KnotSkeleton.astro');
const bundleFallback = read('components/BundleFallback.astro');
const frame = read('components/BoardStatFrame.astro');
const launchStatus = read('pages/launch-status/index.astro');
const launchStatusLib = read('lib/launch-status.ts');
const designSystem = read('pages/design-system.astro');
const primitives = read('styles/components/primitives.css');
const globalCss = read('styles/global.css');

const rule = (source: string, selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = source.match(new RegExp(`(?:^|\\n)[ \\t]*${escaped}[^{]*\\{([^}]*)\\}`));
    assert.ok(match, `${selector} rule exists`);
    return match![1];
};

/** Contents of every @media (prefers-reduced-motion: reduce) block, brace-matched. */
const reducedBlocks = (source: string): string[] => {
    const blocks: string[] = [];
    const marker = '@media (prefers-reduced-motion: reduce)';
    let at = source.indexOf(marker);
    while (at > -1) {
        const open = source.indexOf('{', at);
        let depth = 0;
        let end = open;
        for (; end < source.length; end += 1) {
            if (source[end] === '{') depth += 1;
            else if (source[end] === '}') {
                depth -= 1;
                if (depth === 0) break;
            }
        }
        blocks.push(source.slice(open, end + 1));
        at = source.indexOf(marker, end);
    }
    return blocks;
};

const stylesDir = new URL('styles/', root).pathname;

const walkCss = (dir: string): string[] => {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkCss(full));
        else if (entry.name.endsWith('.css')) out.push(full);
    }
    return out.sort();
};

/** Styles-wide count of `@media (prefers-reduced-motion: reduce)` blocks (plan §4 promised this). */
const reducedCountInStyles = (): number =>
    walkCss(stylesDir).reduce(
        (total, file) =>
            total + (readFileSync(file, 'utf8').match(/@media \(prefers-reduced-motion: reduce\)/g) ?? []).length,
        0,
    );

/** The new knot-skeleton CSS block: from its header comment to its reduced block end. */
const skeletonCss = (): string => {
    const start = primitives.indexOf('/* Knot skeleton');
    assert.ok(start > -1, 'knot-skeleton CSS block header comment exists');
    const reducedAt = primitives.indexOf('@media (prefers-reduced-motion: reduce)', start);
    assert.ok(reducedAt > start, 'a reduced-motion block follows the knot-skeleton rules');
    const end = primitives.indexOf('\n}\n', reducedAt);
    assert.ok(end > reducedAt, 'the reduced-motion block closes at column 0');
    return primitives.slice(start, end + 3);
};

describe('KnotSkeleton component (decorative, knot character)', () => {
    it('exists, is aria-hidden, owns no live region, and reuses HeroKnot', () => {
        assert.ok(skeleton.length > 0, 'KnotSkeleton.astro exists');
        assert.match(skeleton, /aria-hidden="true"/, 'boxes are decorative');
        assert.doesNotMatch(skeleton, /role="status"|aria-live/, 'the caller status line is the sole announcer');
        assert.match(skeleton, /import HeroKnot from/, 'reuses the shipped knot poster asset');
        assert.doesNotMatch(
            skeleton,
            /data-count=/,
            'never data-count: Layout count-up observer (Layout.astro:424) would replace the boxes with a counting number',
        );
        assert.match(skeleton, /variant.*cells.*lines|variant === 'cells'/, 'cells and lines variants exist');
    });

    it('cells grid column count derives from the count prop, keeping the data-cells hook', () => {
        assert.match(
            skeleton,
            /data-cells=\{isCells \? count : undefined\}/,
            'data-cells hook retained (never data-count)',
        );
        assert.match(
            skeleton,
            /class="knot-skeleton-cells"[^>]*style=\{`grid-template-columns: repeat\(\$\{count\}, minmax\(0, 1fr\)\);`\}/,
            'count=4 would lay out 4 columns: the inline style interpolates count',
        );
        assert.doesNotMatch(primitives, /\[data-cells="3"\]/, 'no hardcoded [data-cells="3"] grid in CSS');
    });

    it('renders mark, indeterminate bar track, and boxes — no figures, no numbers', () => {
        assert.match(skeleton, /knot-skeleton-mark/);
        assert.match(skeleton, /knot-skeleton-bar/);
        assert.match(skeleton, /knot-skeleton-box/);
        assert.doesNotMatch(skeleton, /data-board-stat|data-stat=|formatCount/, 'no fake figures are painted');
    });
});

describe('knot-skeleton motion families (§6.3 numbers)', () => {
    it('mark tightens/loosens on the 1.3s character loop', () => {
        assert.match(rule(primitives, '.knot-skeleton-mark'), /animation:\s*knot-skeleton-tighten 1\.3s[^;]*infinite/);
        const frames = primitives.match(/@keyframes knot-skeleton-tighten \{([\s\S]*?)\n\}/);
        assert.ok(frames, 'tighten keyframes exist');
        assert.match(frames![1], /scale\(0\.9[0-9]?\)/, 'the loop tightens (scale below 1)');
        assert.match(frames![1], /scale\(1\.03\)/, 'the loop loosens past 1 (scale 1.03)');
    });

    it('boxes colour-pulse 1.4s between the skeleton tokens, never a gradient', () => {
        assert.match(rule(primitives, '.knot-skeleton-box'), /animation:\s*knot-skeleton-pulse 1\.4s[^;]*infinite/);
        const frames = primitives.match(/@keyframes knot-skeleton-pulse \{([\s\S]*?)\n\}/);
        assert.ok(frames, 'pulse keyframes exist');
        assert.match(frames![1], /background-color:\s*var\(--skeleton-base\)/);
        assert.match(frames![1], /background-color:\s*var\(--skeleton-shine\)/);
        assert.doesNotMatch(skeletonCss(), /linear-gradient/, 'colour pulse, not a gradient sweep');
    });

    it('rows fade by level (1 / 0.8 / 0.6) with per-variant delays: cells 0-330ms, lines 0-220ms', () => {
        // Lines ladder: 0 / 110 / 220ms only (3 lines cannot take a 4th step honestly).
        assert.match(
            primitives,
            /\.knot-skeleton-lines > \.knot-skeleton-box:nth-child\(1\) \{[^}]*animation-delay:\s*0ms/,
        );
        assert.match(
            primitives,
            /\.knot-skeleton-lines > \.knot-skeleton-box:nth-child\(2\) \{[^}]*opacity:\s*0\.8;\s*animation-delay:\s*110ms/,
        );
        assert.match(
            primitives,
            /\.knot-skeleton-lines > \.knot-skeleton-box:nth-child\(3\) \{[^}]*opacity:\s*0\.6;\s*animation-delay:\s*220ms/,
        );
        // Cells ladder: 0 / 110 / 220ms, with the 330ms step on the third cell's label box.
        assert.match(
            primitives,
            /\.knot-skeleton-cell:nth-child\(1\) \.knot-skeleton-box \{[^}]*animation-delay:\s*0ms/,
        );
        assert.match(primitives, /\.knot-skeleton-cell:nth-child\(2\) \{[^}]*opacity:\s*0\.8/);
        assert.match(
            primitives,
            /\.knot-skeleton-cell:nth-child\(2\) \.knot-skeleton-box \{[^}]*animation-delay:\s*110ms/,
        );
        assert.match(primitives, /\.knot-skeleton-cell:nth-child\(3\) \{[^}]*opacity:\s*0\.6/);
        assert.match(
            primitives,
            /\.knot-skeleton-cell:nth-child\(3\) \.knot-skeleton-box \{[^}]*animation-delay:\s*220ms/,
        );
        assert.match(
            primitives,
            /\.knot-skeleton-cell:nth-child\(3\) \.knot-skeleton-box--label \{[^}]*animation-delay:\s*330ms/,
            'cells third label reaches 330ms',
        );
        // Header comment must qualify per variant, never claim an unqualified 0-330ms for both.
        assert.match(skeletonCss(), /cells 0-330ms/, 'header comment qualifies the 330ms reach as cells');
        assert.match(skeletonCss(), /lines 0-220ms/, 'header comment qualifies the lines reach as 220ms');
        assert.doesNotMatch(skeletonCss(), /per-box delays 0-330ms/, 'no unqualified 0-330ms claim remains');
    });

    it('indeterminate bar sweeps at 1.1s', () => {
        assert.match(
            primitives.match(/\.knot-skeleton-bar \{([^}]*)\}/)?.[1] ?? '',
            /animation:\s*knot-skeleton-bar 1\.1s[^;]*infinite/,
            'the bar itself (not its track) sweeps at 1.1s',
        );
        const frames = primitives.match(/@keyframes knot-skeleton-bar \{([\s\S]*?)\n\}/);
        assert.ok(frames, 'bar keyframes exist');
        assert.match(frames![1], /translateX\(-110%\)/, 'the sweep starts off-track left at translateX(-110%)');
        assert.match(frames![1], /translateX\(260%\)/, 'the sweep ends off-track right at translateX(260%)');
    });

    it('uses existing tokens only: no hex, no font-family in the new block', () => {
        const block = skeletonCss();
        assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, 'no new hues');
        assert.doesNotMatch(block, /font-family/, 'no new fonts');
    });
});

describe('reduced motion: static poster, pulse off, bar dimmed', () => {
    it('one block kills mark, box and bar animations explicitly, each selector named in the kill rule', () => {
        const kill = reducedBlocks(primitives).find(
            (b) =>
                b.includes('.knot-skeleton-mark') &&
                b.includes('.knot-skeleton-box') &&
                b.includes('.knot-skeleton-bar'),
        );
        assert.ok(kill, 'a reduced block names all three new families');
        const animAt = kill!.indexOf('animation: none');
        assert.ok(animAt > -1, 'the kill rule carries animation: none');
        const ruleOpen = kill!.lastIndexOf('{', animAt);
        // Selector text of the animation:none rule: after the @media block's own '{', before the rule's '{'.
        const selText = kill!.slice(kill!.indexOf('{') + 1, ruleOpen);
        for (const sel of ['.knot-skeleton-mark', '.knot-skeleton-box', '.knot-skeleton-bar']) {
            assert.ok(selText.includes(sel), `${sel} is individually named in the animation:none selector list`);
        }
        assert.match(
            kill!,
            /\.knot-skeleton-mark\s*\{[^}]*transform:\s*none/,
            'mark transform is killed too, not just its animation',
        );
    });

    it('descendant knot poster families are killed by their own reduced block', () => {
        // The later poster reduced block in primitives.css kills the HeroKnot descendants inside the skeleton.
        const posterKill = reducedBlocks(primitives).find(
            (b) => b.includes('.knot-poster') && b.includes('.knot-thread'),
        );
        assert.ok(posterKill, 'a reduced block kills the descendant poster families');
        const animAt = posterKill!.indexOf('animation: none');
        assert.ok(animAt > -1, 'the poster kill rule carries animation: none');
        const selText = posterKill!.slice(posterKill!.indexOf('{') + 1, posterKill!.lastIndexOf('{', animAt));
        for (const sel of ['.knot-tick path', '.knot-thread', '.knot-end', '.knot-poster']) {
            assert.ok(selText.includes(sel), `${sel} is individually named in the poster animation:none selector list`);
        }
    });

    it('styles carry at least 19 reduced-motion blocks in total', () => {
        const count = reducedCountInStyles();
        assert.ok(
            count >= 19,
            `styles-wide @media (prefers-reduced-motion: reduce) count is ${count} (plan §4 promised >= 19)`,
        );
    });

    it('bar is dimmed static and boxes rest at the base colour', () => {
        const kill = reducedBlocks(primitives).find((b) => b.includes('.knot-skeleton-bar'));
        assert.ok(kill, 'reduced block with the bar exists');
        assert.match(kill!, /\.knot-skeleton-bar \{[^}]*opacity:\s*0\.35/);
        assert.match(kill!, /background:\s*var\(--skeleton-base\)|background-color:\s*var\(--skeleton-base\)/);
    });

    it('no hover transform exists to kill (vote-motion M1 lesson, by construction)', () => {
        assert.doesNotMatch(primitives, /\.knot-skeleton[^{]*:hover/, 'the skeleton has no hover rules at all');
    });
});

describe('board stat frame: skeleton only during the real fetch', () => {
    it('renders the cells skeleton once, visible, before the hidden grid', () => {
        assert.match(frame, /import KnotSkeleton from/);
        assert.strictEqual((frame.match(/<KnotSkeleton /g) ?? []).length, 1, 'skeleton rendered once');
        assert.match(frame, /<div id="board-stats-skeleton">\s*<KnotSkeleton variant="cells"/);
        const skeletonAt = frame.indexOf('id="board-stats-skeleton"');
        const gridAt = frame.indexOf('id="board-stats-grid"');
        assert.ok(skeletonAt > -1 && gridAt > skeletonAt, 'skeleton sits where the grid will appear');
        assert.doesNotMatch(
            frame,
            /id="board-stats-skeleton"[^>]*hidden/,
            'skeleton ships visible (the fetch is in flight)',
        );
    });

    it('hides the skeleton on success and on error; gate and status pair unchanged', () => {
        assert.strictEqual(
            (frame.match(/board-stats-skeleton[^;]*hidden = true|getElementById\('board-stats-skeleton'\)/g) ?? [])
                .length >= 1,
            true,
            'script finds the skeleton wrapper',
        );
        const success = frame.slice(frame.indexOf('grid.hidden = false') - 400, frame.indexOf('grid.hidden = false'));
        assert.match(success, /skeleton[^;]*hidden = true/, 'skeleton hides before the grid reveals');
        const caught = frame.slice(frame.indexOf('} catch {'));
        assert.match(caught, /skeleton[^;]*hidden = true/, 'skeleton hides in the catch too (no stuck skeleton)');
        const gate = frame.indexOf('isReadableCount(stats[key])');
        assert.ok(
            gate > -1 && gate < frame.indexOf('grid.hidden = false'),
            'readability gate still precedes the reveal',
        );
        assert.match(frame, /id="board-stats-readat"[^>]*role="status"/);
        assert.match(frame, /id="board-stats-error"[^>]*role="status"/);
    });

    it('noscript hides the skeleton (no JS means no fetch means no fake loading)', () => {
        assert.match(frame, /<noscript>[\s\S]*?#board-stats-skeleton\s*\{\s*display:\s*none;?\s*\}/);
    });

    it('holds F15: hidden wrappers carry no display rule of their own, so display is restored after unhide', () => {
        assert.match(
            globalCss,
            /\[hidden\]\s*\{\s*display:\s*none !important;/,
            'global [hidden] !important rule present',
        );
        // Scope-read: within primitives.css the wrapper ids carry no display rule at all, so
        // removing `hidden` restores the div's default block display (nothing to override back).
        assert.doesNotMatch(
            primitives,
            /#board-stats-skeleton/,
            'board skeleton wrapper has no primitives rule (scope: primitives.css)',
        );
        assert.doesNotMatch(
            primitives,
            /#listing-skeleton/,
            'listing skeleton wrapper has no primitives rule (scope: primitives.css)',
        );
        assert.doesNotMatch(
            frame,
            /id="board-stats-skeleton"[^>]*style=/,
            'board skeleton wrapper carries no inline display style',
        );
        assert.doesNotMatch(
            launchStatus,
            /id="listing-skeleton"[^>]*style=/,
            'listing skeleton wrapper carries no inline display style',
        );
    });
});

describe('launch-status shell: skeleton under the retained status text', () => {
    it('renders the lines skeleton once, keeps the live region and hidden body', () => {
        assert.match(launchStatus, /import KnotSkeleton from/);
        assert.strictEqual((launchStatus.match(/<KnotSkeleton /g) ?? []).length, 1, 'skeleton rendered once');
        assert.match(launchStatus, /<div id="listing-skeleton">\s*<KnotSkeleton variant="lines"/);
        assert.match(launchStatus, /id="listing-root" aria-live="polite"/, 'section live region retained');
        assert.match(launchStatus, /Reading this listing/, 'loading status text retained as the announcer');
        assert.match(launchStatus, /id="listing-body" hidden/, 'body still ships hidden');
    });

    it('show() hides the skeleton on every outcome, and load() reaches show() on every path it can take', () => {
        const showAt = launchStatus.indexOf('function show(');
        const scope = launchStatus.slice(showAt, showAt + 700);
        assert.match(scope, /skeleton[^;]*hidden = true/, 'show() hides the skeleton before painting copy');
        assert.doesNotMatch(launchStatus, /listing-skeleton"[^>]*hidden/, 'skeleton ships visible while fetching');
        const loadAt = launchStatus.indexOf('async function load()');
        assert.ok(loadAt > -1, 'load() exists');
        const loadScope = launchStatus.slice(loadAt, launchStatus.indexOf('\n    load();', loadAt));
        assert.ok(loadScope.length > 0, 'load() scope is readable to its call site');
        assert.match(
            loadScope,
            /try\s*\{/,
            'load() body is wrapped in try so a pre-fetch throw (e.g. storage access in readMakerSession) cannot strand the skeleton',
        );
        assert.match(
            loadScope,
            /catch\s*\{[\s\S]*?show\(ERROR/,
            'the catch path shows the shared ERROR copy, which hides skeleton and loading text',
        );
        assert.match(loadScope, /if \(!slug\) \{[\s\S]*?show\(/, 'no-slug path reaches show()');
        assert.match(loadScope, /outcome\.state !== 'ok'\) \{[\s\S]*?show\(/, 'non-ok path reaches show()');
        assert.ok(
            (loadScope.match(/show\(/g) ?? []).length >= 4,
            'no-slug, non-ok, ok and catch paths all call show()',
        );
        const tryAt = loadScope.indexOf('try {');
        const makerAt = loadScope.indexOf('readMakerSession(slug)');
        const fetchAt = loadScope.indexOf('fetchListing(');
        assert.ok(
            tryAt > -1 && makerAt > tryAt && fetchAt > makerAt,
            'maker session is read inside the try, before the fetch',
        );
    });

    it('fetchListing bounds its fetch with the board 10s timeout signal', () => {
        assert.match(
            launchStatusLib,
            /doFetch\(url, \{ headers, signal: AbortSignal\.timeout\(10000\) \}\)/,
            'fetchListing passes AbortSignal.timeout(10000), mirroring BoardStatFrame',
        );
    });

    it('noscript hides the skeleton and the loading text (no stuck Reading… with JS off)', () => {
        assert.match(
            launchStatus,
            /<noscript>\s*<style>\s*#listing-skeleton\s*\{\s*display:\s*none;?\s*\}\s*#listing-loading\s*\{\s*display:\s*none;?\s*\}\s*<\/style>\s*<\/noscript>/,
        );
    });
});

describe('bundle-failure fallback: a dead bundle cannot strand the skeleton (states review m2 residue)', () => {
    // Source guards only: the bun unit env has no DOM, so the flag-not-set path is
    // carried by the browser probe (bundle-blocked route-abort frames), not here.
    const propsOf = (source: string): string =>
        source.slice(source.indexOf('<BundleFallback'), source.indexOf('/>', source.indexOf('<BundleFallback')));

    it('shared inline fallback: non-module script, DOMContentLoaded + 3000ms timer, alive-flag guard, generic DOM trip', () => {
        assert.ok(bundleFallback.length > 0, 'BundleFallback.astro exists');
        assert.match(
            bundleFallback,
            /<script is:inline define:vars=/,
            'inline (never bundled as a module, so it runs even when the page bundle 404s)',
        );
        const scriptBody = bundleFallback.slice(bundleFallback.indexOf('<script is:inline'));
        assert.doesNotMatch(
            scriptBody,
            /type="module"|fetch\(|import\s/,
            'the fallback script itself fetches and imports nothing (comments above may explain modules)',
        );
        const dclAt = bundleFallback.indexOf("addEventListener('DOMContentLoaded'");
        assert.ok(dclAt > -1, 'timer is anchored on DOMContentLoaded');
        const timerAt = bundleFallback.indexOf('setTimeout', dclAt);
        assert.ok(
            timerAt > dclAt,
            'the timeout is set inside the DOMContentLoaded handler (Astro bundles are deferred modules: a healthy bundle has executed before DOMContentLoaded, so the flag check can never trip on the healthy path)',
        );
        assert.match(
            bundleFallback,
            /FALLBACK_MS\s*=\s*3000/,
            'timeout constant is 3000ms after DOMContentLoaded (comfortably past bundle execution, far under the 10s fetch abort)',
        );
        assert.match(
            bundleFallback,
            /if\s*\([^)]*window\[flag\]\)\s*return/,
            'alive-flag guard: a bundle that ran cancels the trip',
        );
        assert.match(bundleFallback, /el\.hidden\s*=\s*true/, 'trip hides (skeleton / loading lines)');
        assert.match(bundleFallback, /el\.hidden\s*=\s*false/, 'trip shows (existing error/body elements)');
        assert.match(bundleFallback, /el\.textContent\s*=\s*''/, 'trip can clear a status line');
        assert.match(bundleFallback, /el\.textContent\s*=\s*text/, 'trip can paint existing error copy');
        assert.match(bundleFallback, /setAttribute\(/, 'trip can set attributes (badge tone)');
    });

    it('board host: fallback reuses the shipped error sentence element, and the bundled script marks alive first', () => {
        assert.match(frame, /import BundleFallback from/);
        const props = propsOf(frame);
        assert.match(props, /flag="wkBoardStatsAlive"/, 'board alive flag name');
        assert.match(props, /board-stats-skeleton/, 'trip hides the skeleton');
        assert.match(props, /board-stats-readat/, 'trip clears the Reading… status (mirrors the catch path)');
        assert.match(
            props,
            /board-stats-error/,
            'trip shows the existing error element (its copy already ships in the DOM, no new wording)',
        );
        assert.match(frame, /The totals could not be read just now/, 'existing board error copy is the reused string');
        const flagAt = frame.indexOf('wkBoardStatsAlive = true');
        assert.ok(flagAt > -1, 'bundled script sets the alive flag');
        assert.ok(flagAt < frame.indexOf('loadBoardStats();'), 'flag is set before the fetch starts');
        assert.ok(
            flagAt > frame.lastIndexOf('<script>\n'),
            'flag assignment lives in the bundled module script, not the inline fallback',
        );
    });

    it('launch-status host: fallback repaints the shared ERROR copy into the existing elements, alive flag first', () => {
        assert.match(launchStatus, /import BundleFallback from/);
        assert.match(
            launchStatus,
            /import \{[^}]*ERROR[^}]*\} from '\.\.\/\.\.\/lib\/launch-status'/,
            'frontmatter imports the one ERROR copy (no second wording to drift)',
        );
        assert.doesNotMatch(
            launchStatus,
            /The launch service did not answer/,
            'ERROR body is not duplicated as a literal in the page',
        );
        const props = propsOf(launchStatus);
        assert.match(props, /flag="wkListingAlive"/, 'listing alive flag name');
        assert.match(props, /listing-skeleton/, 'trip hides the skeleton');
        assert.match(props, /listing-loading/, 'trip hides the Reading… line');
        assert.match(props, /listing-body/, 'trip shows the existing body element');
        assert.match(props, /ERROR\.eyebrow/, 'trip paints ERROR.eyebrow');
        assert.match(props, /ERROR\.headline/, 'trip paints ERROR.headline');
        assert.match(props, /ERROR\.body/, 'trip paints ERROR.body');
        assert.match(props, /badgeVariant\('unknown'\)/, 'trip sets the same badge tone show(ERROR, unknown) sets');
        const flagAt = launchStatus.indexOf('wkListingAlive = true');
        assert.ok(flagAt > -1, 'bundled script sets the alive flag');
        assert.ok(flagAt < launchStatus.indexOf('\n    load();'), 'flag is set before load() runs');
    });
});

describe('no fake loading anywhere else', () => {
    it('SSG boards, search and newsletter render no skeleton', () => {
        for (const rel of [
            'pages/launches/index.astro',
            'pages/launches/week.astro',
            'pages/launches/month.astro',
            'pages/launches/rising.astro',
            'pages/launches/upcoming.astro',
            'pages/launches/winners/index.astro',
            'pages/search/index.astro',
            'pages/newsletter/index.astro',
            'pages/stats.astro',
        ]) {
            assert.doesNotMatch(read(rel), /KnotSkeleton/, `${rel} carries no skeleton (SSG or named remainder)`);
        }
    });

    it('design-system showcases the knot skeleton', () => {
        assert.match(designSystem, /import KnotSkeleton from/);
        assert.match(designSystem, /<KnotSkeleton variant="lines"/);
        assert.match(designSystem, /<KnotSkeleton variant="cells"/);
    });
});
