import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
    extractBalancedBlock,
    extractBlock,
    extractCssRuleBlocks,
    stripAstroComments,
    stripCssComments,
} from './guard-helpers';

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

const ruleOf = (source: string, selector: string): string | null => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const blocks = extractCssRuleBlocks(stripCssComments(source), new RegExp(`^${escaped}(?:\\s|,|$)`));
    return blocks[0] ?? null;
};

/** Contents of every @media (prefers-reduced-motion: reduce) block, brace-matched. */
const reducedBlocks = (source: string): string[] =>
    extractCssRuleBlocks(stripCssComments(source), /^@media \(prefers-reduced-motion: reduce\)/);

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
    walkCss(stylesDir).reduce((total, file) => total + reducedBlocks(readFileSync(file, 'utf8')).length, 0);

/** The new knot-skeleton CSS block: from its header comment to its reduced block end. */
const skeletonCssBlock = (css: string): string | null => {
    const start = css.indexOf('/* Knot skeleton');
    if (start < 0) return null;
    const reducedAt = css.indexOf('@media (prefers-reduced-motion: reduce)', start);
    if (reducedAt <= start) return null;
    const end = css.indexOf('\n}\n', reducedAt);
    if (end <= reducedAt) return null;
    return css.slice(start, end + 3);
};

const hasDecorativeKnotSkeleton = (skeletonSrc: string, primitivesCss: string): boolean => {
    const clean = stripAstroComments(skeletonSrc);
    const cleanCss = stripCssComments(primitivesCss);
    return (
        clean.length > 0 &&
        /aria-hidden="true"/.test(clean) &&
        !/role="status"|aria-live/.test(clean) &&
        /import HeroKnot from/.test(clean) &&
        !/data-count=/.test(clean) &&
        /variant.*cells.*lines|variant === 'cells'/.test(clean) &&
        /data-cells=\{isCells \? count : undefined\}/.test(clean) &&
        /class="knot-skeleton-cells"[^>]*style=\{`grid-template-columns: repeat\(\$\{count\}, minmax\(0, 1fr\)\);`\}/.test(
            clean,
        ) &&
        !/\[data-cells="3"\]/.test(cleanCss) &&
        /knot-skeleton-mark/.test(clean) &&
        /knot-skeleton-bar/.test(clean) &&
        /knot-skeleton-box/.test(clean) &&
        !/data-board-stat|data-stat=|formatCount/.test(clean)
    );
};

const hasValidSkeletonMotion = (primitivesCss: string): boolean => {
    const cleanCss = stripCssComments(primitivesCss);
    const markRule = ruleOf(cleanCss, '.knot-skeleton-mark');
    const tighten = extractBlock(cleanCss, /@keyframes knot-skeleton-tighten\b/);
    const boxRule = ruleOf(cleanCss, '.knot-skeleton-box');
    const pulse = extractBlock(cleanCss, /@keyframes knot-skeleton-pulse\b/);
    const barRule = ruleOf(cleanCss, '.knot-skeleton-bar');
    const barFrames = extractBlock(cleanCss, /@keyframes knot-skeleton-bar\b/);
    const rawBlock = skeletonCssBlock(primitivesCss);
    if (!markRule || !tighten || !boxRule || !pulse || !barRule || !barFrames || !rawBlock) return false;
    return (
        /animation:\s*knot-skeleton-tighten 1\.3s[^;]*infinite/.test(markRule) &&
        /scale\(0\.9[0-9]?\)/.test(tighten) &&
        /scale\(1\.03\)/.test(tighten) &&
        /animation:\s*knot-skeleton-pulse 1\.4s[^;]*infinite/.test(boxRule) &&
        /background-color:\s*var\(--skeleton-base\)/.test(pulse) &&
        /background-color:\s*var\(--skeleton-shine\)/.test(pulse) &&
        !/linear-gradient/.test(rawBlock) &&
        /\.knot-skeleton-lines > \.knot-skeleton-box:nth-child\(1\) \{[^}]*animation-delay:\s*0ms/.test(cleanCss) &&
        /\.knot-skeleton-lines > \.knot-skeleton-box:nth-child\(2\) \{[^}]*opacity:\s*0\.8;\s*animation-delay:\s*110ms/.test(
            cleanCss,
        ) &&
        /\.knot-skeleton-lines > \.knot-skeleton-box:nth-child\(3\) \{[^}]*opacity:\s*0\.6;\s*animation-delay:\s*220ms/.test(
            cleanCss,
        ) &&
        /\.knot-skeleton-cell:nth-child\(1\) \.knot-skeleton-box \{[^}]*animation-delay:\s*0ms/.test(cleanCss) &&
        /\.knot-skeleton-cell:nth-child\(2\) \{[^}]*opacity:\s*0\.8/.test(cleanCss) &&
        /\.knot-skeleton-cell:nth-child\(2\) \.knot-skeleton-box \{[^}]*animation-delay:\s*110ms/.test(cleanCss) &&
        /\.knot-skeleton-cell:nth-child\(3\) \{[^}]*opacity:\s*0\.6/.test(cleanCss) &&
        /\.knot-skeleton-cell:nth-child\(3\) \.knot-skeleton-box \{[^}]*animation-delay:\s*220ms/.test(cleanCss) &&
        /\.knot-skeleton-cell:nth-child\(3\) \.knot-skeleton-box--label \{[^}]*animation-delay:\s*330ms/.test(
            cleanCss,
        ) &&
        /cells 0-330ms/.test(rawBlock) &&
        /lines 0-220ms/.test(rawBlock) &&
        !/per-box delays 0-330ms/.test(rawBlock) &&
        /animation:\s*knot-skeleton-bar 1\.1s[^;]*infinite/.test(barRule) &&
        /translateX\(-110%\)/.test(barFrames) &&
        /translateX\(260%\)/.test(barFrames) &&
        !/#[0-9a-fA-F]{3,8}\b/.test(rawBlock) &&
        !/font-family/.test(rawBlock)
    );
};

const killsSkeletonReducedMotion = (primitivesCss: string): boolean => {
    const cleanCss = stripCssComments(primitivesCss);
    const blocks = reducedBlocks(cleanCss);
    const kill = blocks.find(
        (b) =>
            b.includes('.knot-skeleton-mark') && b.includes('.knot-skeleton-box') && b.includes('.knot-skeleton-bar'),
    );
    const posterKill = blocks.find((b) => b.includes('.knot-poster') && b.includes('.knot-thread'));
    if (!kill || !posterKill) return false;
    const animAt = kill.indexOf('animation: none');
    if (animAt < 0) return false;
    const selText = kill.slice(0, kill.lastIndexOf('{', animAt));
    const posterAnimAt = posterKill.indexOf('animation: none');
    if (posterAnimAt < 0) return false;
    const posterSelText = posterKill.slice(0, posterKill.lastIndexOf('{', posterAnimAt));
    return (
        ['.knot-skeleton-mark', '.knot-skeleton-box', '.knot-skeleton-bar'].every((sel) => selText.includes(sel)) &&
        /\.knot-skeleton-mark\s*\{[^}]*transform:\s*none/.test(kill) &&
        ['.knot-tick path', '.knot-thread', '.knot-end', '.knot-poster'].every((sel) => posterSelText.includes(sel)) &&
        /\.knot-skeleton-bar \{[^}]*opacity:\s*0\.35/.test(kill) &&
        /background:\s*var\(--skeleton-base\)|background-color:\s*var\(--skeleton-base\)/.test(kill) &&
        !/\.knot-skeleton[^{]*:hover/.test(cleanCss)
    );
};

const wiresBoardStatFrameSkeleton = (frameSrc: string, globalStyle: string, primitivesCss: string): boolean => {
    const clean = stripAstroComments(frameSrc);
    const skeletonAt = clean.indexOf('id="board-stats-skeleton"');
    const gridAt = clean.indexOf('id="board-stats-grid"');
    const revealAt = clean.indexOf('asyncState.setReady(');
    const catchAt = clean.indexOf('} catch {');
    const gateAt = clean.indexOf('isReadableCount(stats[key])');
    if (skeletonAt < 0 || gridAt <= skeletonAt || revealAt < 0 || catchAt < 0 || gateAt < 0 || gateAt >= revealAt)
        return false;
    const caught = clean.slice(catchAt);
    return (
        /import KnotSkeleton from/.test(clean) &&
        (clean.match(/<KnotSkeleton /g) ?? []).length === 1 &&
        /<div id="board-stats-skeleton">\s*<KnotSkeleton variant="cells"/.test(clean) &&
        !/id="board-stats-skeleton"[^>]*hidden/.test(clean) &&
        /const asyncState = createAsyncState\(\{[\s\S]*?loading:\s*skeleton[\s\S]*?ready:\s*grid/.test(clean) &&
        /asyncState\.setReady\(/.test(clean.slice(gateAt)) &&
        /asyncState\.setError\(/.test(caught) &&
        /<ErrorState[\s\S]*?id="board-stats-error"[\s\S]*?\bhidden\b/.test(clean) &&
        /id="board-stats-readat"[^>]*role="status"/.test(clean) &&
        /id="board-stats-error"[\s\S]*?role="status"/.test(clean) &&
        /<noscript>[\s\S]*?#board-stats-skeleton\s*\{\s*display:\s*none;?\s*\}/.test(clean) &&
        /\[hidden\]\s*\{\s*display:\s*none !important;/.test(stripCssComments(globalStyle)) &&
        !/#board-stats-skeleton/.test(stripCssComments(primitivesCss)) &&
        !/id="board-stats-skeleton"[^>]*style=/.test(clean)
    );
};

const wiresLaunchStatusSkeleton = (statusSrc: string, statusLibSrc: string, primitivesCss: string): boolean => {
    const clean = stripAstroComments(statusSrc);
    const showSig = clean.match(/function show\s*\([^)]*\)\s*\{/);
    const showBlock =
        showSig?.index !== undefined ? extractBalancedBlock(clean, showSig.index + showSig[0].length - 1) : null;
    const loadBlock = extractBlock(clean, /async function load\s*\(\)\s*\{/);
    if (!showBlock || !loadBlock) return false;
    const tryAt = loadBlock.indexOf('try {');
    const makerAt = loadBlock.indexOf('readMakerSession(slug)');
    const fetchAt = loadBlock.indexOf('fetchListing(');
    return (
        /import KnotSkeleton from/.test(clean) &&
        (clean.match(/<KnotSkeleton /g) ?? []).length === 1 &&
        /<div id="listing-skeleton">\s*<KnotSkeleton variant="lines"/.test(clean) &&
        /id="listing-root" aria-live="polite"/.test(clean) &&
        /Reading this listing/.test(clean) &&
        /id="listing-body" hidden/.test(clean) &&
        /skeleton[^;]*hidden = true/.test(showBlock) &&
        !/listing-skeleton"[^>]*hidden/.test(clean) &&
        /try\s*\{/.test(loadBlock) &&
        /catch\s*\{[\s\S]*?show\(ERROR/.test(loadBlock) &&
        /if \(!slug\) \{[\s\S]*?show\(/.test(loadBlock) &&
        /outcome\.state !== 'ok'\) \{[\s\S]*?show\(/.test(loadBlock) &&
        (loadBlock.match(/show\(/g) ?? []).length >= 4 &&
        tryAt > -1 &&
        makerAt > tryAt &&
        fetchAt > makerAt &&
        /doFetch\(url, \{ headers, signal: AbortSignal\.timeout\(10000\) \}\)/.test(statusLibSrc) &&
        /<noscript>\s*<style>\s*#listing-skeleton\s*\{\s*display:\s*none;?\s*\}\s*#listing-loading\s*\{\s*display:\s*none;?\s*\}\s*<\/style>\s*<\/noscript>/.test(
            clean,
        ) &&
        !/#listing-skeleton/.test(stripCssComments(primitivesCss)) &&
        !/id="listing-skeleton"[^>]*style=/.test(clean)
    );
};

const propsOfBundleFallback = (source: string): string => {
    const start = source.indexOf('<BundleFallback');
    if (start < 0) return '';
    const end = source.indexOf('/>', start);
    return end < 0 ? '' : source.slice(start, end);
};

const hasValidBundleFallback = (fallbackSrc: string, frameSrc: string, statusSrc: string): boolean => {
    const cleanFallback = stripAstroComments(fallbackSrc);
    const scriptStart = cleanFallback.indexOf('<script is:inline');
    if (scriptStart < 0) return false;
    const scriptBody = cleanFallback.slice(scriptStart);
    const dclAt = cleanFallback.indexOf("addEventListener('DOMContentLoaded'");
    const timerAt = dclAt >= 0 ? cleanFallback.indexOf('setTimeout', dclAt) : -1;
    const cleanFrame = stripAstroComments(frameSrc);
    const frameProps = propsOfBundleFallback(cleanFrame);
    const frameFlagAt = cleanFrame.indexOf('wkBoardStatsAlive = true');
    const cleanStatus = stripAstroComments(statusSrc);
    const statusProps = propsOfBundleFallback(cleanStatus);
    const statusFlagAt = cleanStatus.indexOf('wkListingAlive = true');
    return (
        /<script is:inline define:vars=/.test(cleanFallback) &&
        !/type="module"|fetch\(|import\s/.test(scriptBody) &&
        dclAt > -1 &&
        timerAt > dclAt &&
        /FALLBACK_MS\s*=\s*3000/.test(cleanFallback) &&
        /if\s*\([^)]*window\[flag\]\)\s*return/.test(cleanFallback) &&
        /el\.hidden\s*=\s*true/.test(cleanFallback) &&
        /el\.hidden\s*=\s*false/.test(cleanFallback) &&
        /el\.textContent\s*=\s*''/.test(cleanFallback) &&
        /el\.textContent\s*=\s*text/.test(cleanFallback) &&
        /setAttribute\(/.test(cleanFallback) &&
        /import BundleFallback from/.test(cleanFrame) &&
        /flag="wkBoardStatsAlive"/.test(frameProps) &&
        /board-stats-skeleton/.test(frameProps) &&
        /board-stats-readat/.test(frameProps) &&
        /board-stats-error/.test(frameProps) &&
        /The totals could not be read just now/.test(cleanFrame) &&
        frameFlagAt > -1 &&
        frameFlagAt < cleanFrame.indexOf('loadBoardStats();') &&
        frameFlagAt > cleanFrame.lastIndexOf('<script>\n') &&
        /import BundleFallback from/.test(cleanStatus) &&
        /import \{[^}]*ERROR[^}]*\} from '\.\.\/\.\.\/lib\/launch-status'/.test(cleanStatus) &&
        !/The launch service did not answer/.test(cleanStatus) &&
        /flag="wkListingAlive"/.test(statusProps) &&
        /listing-skeleton/.test(statusProps) &&
        /listing-loading/.test(statusProps) &&
        /listing-body/.test(statusProps) &&
        /ERROR\.eyebrow/.test(statusProps) &&
        /ERROR\.headline/.test(statusProps) &&
        /ERROR\.body/.test(statusProps) &&
        /badgeVariant\('unknown'\)/.test(statusProps) &&
        statusFlagAt > -1 &&
        statusFlagAt < cleanStatus.indexOf('\n    load();')
    );
};

describe('KnotSkeleton component (decorative, knot character)', () => {
    it('is decorative, aria-hidden, derives grid columns from count, and paints no fake figures', () => {
        assert.strictEqual(hasDecorativeKnotSkeleton(skeleton, primitives), true);
    });

    it('negative control: adding role="status" or data-count to KnotSkeleton fails the guard', () => {
        assert.strictEqual(hasDecorativeKnotSkeleton(`${skeleton}\n<div role="status"></div>`, primitives), false);
        assert.strictEqual(hasDecorativeKnotSkeleton(`${skeleton}\n<span data-count="3"></span>`, primitives), false);
    });
});

describe('knot-skeleton motion families (§6.3 numbers)', () => {
    it('enforces tighten/pulse/bar timings, per-variant delay ladders, and token-only styling', () => {
        assert.strictEqual(hasValidSkeletonMotion(primitives), true);
    });

    it('negative control: introducing linear-gradient into the knot-skeleton block fails the motion guard', () => {
        const mutated = primitives.replace(
            'background-color: var(--skeleton-shine)',
            'background: linear-gradient(90deg, #fff, #eee)',
        );
        assert.strictEqual(hasValidSkeletonMotion(mutated), false);
    });
});

describe('reduced motion: static poster, pulse off, bar dimmed', () => {
    it('explicitly kills mark, box, bar, and poster animations with no hover rules', () => {
        assert.strictEqual(killsSkeletonReducedMotion(primitives), true);
    });

    it('negative control: adding a :hover rule on .knot-skeleton fails the reduced-motion guard', () => {
        assert.strictEqual(
            killsSkeletonReducedMotion(`${primitives}\n.knot-skeleton-box:hover { transform: scale(1.02); }`),
            false,
        );
    });

    it('styles carry at least 19 reduced-motion blocks in total', () => {
        const count = reducedCountInStyles();
        assert.ok(
            count >= 19,
            `styles-wide @media (prefers-reduced-motion: reduce) count is ${count} (plan §4 promised >= 19)`,
        );
    });
});

describe('board stat frame: skeleton only during the real fetch', () => {
    it('renders visible cells skeleton, hides on success/error/noscript, and holds F15', () => {
        assert.strictEqual(wiresBoardStatFrameSkeleton(frame, globalCss, primitives), true);
    });

    it('negative control: shipping the board skeleton hidden fails the board-stat-frame guard', () => {
        assert.strictEqual(
            wiresBoardStatFrameSkeleton(
                frame.replace('id="board-stats-skeleton"', 'id="board-stats-skeleton" hidden'),
                globalCss,
                primitives,
            ),
            false,
        );
    });

    it('hides the skeleton on success and on error; gate and status pair unchanged', () => {
        assert.strictEqual(
            (frame.match(/getElementById\('board-stats-skeleton'\)/g) ?? []).length >= 1,
            true,
            'script finds the skeleton wrapper',
        );
        assert.match(
            frame,
            /createAsyncState\(\{[\s\S]*?loading:\s*skeleton/,
            'asyncState owns skeleton visibility transitions',
        );
        const revealAt = frame.indexOf('asyncState.setReady(');
        assert.ok(revealAt > -1, 'success path calls asyncState.setReady');
        const caught = frame.slice(frame.indexOf('} catch {'));
        assert.match(
            caught,
            /asyncState\.setError\(/,
            'catch path calls asyncState.setError (hides skeleton, no stuck loader)',
        );
        const gate = frame.indexOf('isReadableCount(stats[key])');
        assert.ok(gate > -1 && gate < revealAt, 'readability gate still precedes the reveal');
        assert.match(frame, /id="board-stats-readat"[^>]*role="status"/);
        assert.match(frame, /id="board-stats-error"[\s\S]*?role="status"/);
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
    it('hides skeleton across every show()/load() path, bounds fetch to 10s, and hides in noscript', () => {
        assert.strictEqual(wiresLaunchStatusSkeleton(launchStatus, launchStatusLib, primitives), true);
    });

    it('negative control: dropping AbortSignal.timeout(10000) fails the launch-status guard', () => {
        assert.strictEqual(
            wiresLaunchStatusSkeleton(
                launchStatus,
                launchStatusLib.replace('AbortSignal.timeout(10000)', 'undefined'),
                primitives,
            ),
            false,
        );
    });
});

describe('bundle-failure fallback: a dead bundle cannot strand the skeleton (states review m2 residue)', () => {
    it('inline fallback and both hosts wire alive flags before fetches start', () => {
        assert.strictEqual(hasValidBundleFallback(bundleFallback, frame, launchStatus), true);
    });

    it('negative control: importing inside BundleFallback script fails the inline fallback guard', () => {
        assert.strictEqual(
            hasValidBundleFallback(
                bundleFallback.replace('<script is:inline', '<script is:inline type="module"'),
                frame,
                launchStatus,
            ),
            false,
        );
    });
});

describe('no fake loading anywhere else', () => {
    it('pure SSG boards and newsletter render no skeleton', () => {
        for (const rel of [
            'pages/launches/index.astro',
            'pages/launches/week.astro',
            'pages/launches/month.astro',
            'pages/launches/rising.astro',
            'pages/launches/upcoming.astro',
            'pages/launches/winners/index.astro',
            'pages/newsletter/index.astro',
        ]) {
            assert.doesNotMatch(
                stripAstroComments(read(rel)),
                /KnotSkeleton/,
                `${rel} carries no skeleton (pure SSG page)`,
            );
        }
    });

    it('verified client-fetch routes (stats, search) are separated from pure SSG pages', () => {
        const statsPage = read('pages/stats.astro');
        const searchPage = read('pages/search/index.astro');
        assert.match(
            statsPage,
            /fetch\(`\$\{getApiBaseUrl\(\)\}\/api\/stats`/,
            'stats.astro performs a real client fetch',
        );
        assert.match(statsPage, /import KnotSkeleton from/, 'stats.astro uses KnotSkeleton while fetching');
        assert.match(
            statsPage,
            /<KnotSkeleton id="stats-skeleton"/,
            'stats.astro renders KnotSkeleton with direct id toggle',
        );
        assert.match(
            statsPage,
            /<noscript>[\s\S]*?#stats-skeleton\s*\{\s*display:\s*none;?\s*\}/,
            'stats.astro hides skeleton when JS is disabled',
        );
        assert.match(
            statsPage,
            /<BundleFallback[\s\S]*?flag="wkStatsAlive"/,
            'stats.astro protects skeleton with BundleFallback',
        );
        assert.match(searchPage, /pagefind\.search\(/, 'search/index.astro performs a real client-side Pagefind query');
    });

    it('design-system showcases the knot skeleton and upgraded ErrorState variants', () => {
        const cleanDs = stripAstroComments(designSystem);
        assert.match(cleanDs, /import KnotSkeleton from/);
        assert.match(cleanDs, /<KnotSkeleton variant="lines"/);
        assert.match(cleanDs, /<KnotSkeleton variant="cells"/);
        assert.match(cleanDs, /<ErrorState[\s\S]*?retryType="button"/);
        assert.match(cleanDs, /<ErrorState[\s\S]*?compact/);
    });
});
