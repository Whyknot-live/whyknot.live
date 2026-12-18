import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractBlock, extractCssRuleBlocks, readSource, stripAstroComments, stripCssComments } from './guard-helpers';

// REVERSE-ENGINEER §10 step 2 (11 Dec 2026): motion tokens + full vote anatomy (§6.2)
// + page-in 0.38s on page roots + list stagger 55ms. Timings are the reference spec's
// numbers (Nov CSS census); curves are tokenised as --ease-out-soft / --ease-bounce.
// Source guards, same pattern as boost-control.test.ts: every one of these builds and
// typechecks whatever the CSS says, so the source itself is the thing under test.

const tokens = readSource(import.meta.url, '../styles/tokens.css');
const primitives = readSource(import.meta.url, '../styles/components/primitives.css');
const layoutCss = readSource(import.meta.url, '../styles/components/layout.css');
const button = readSource(import.meta.url, '../components/BoostButton.astro');
const layoutAstro = readSource(import.meta.url, '../layouts/Layout.astro');

const ruleOf = (source: string, selector: string): string | null => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const blocks = extractCssRuleBlocks(stripCssComments(source), new RegExp(`^${escaped}(?:\\s|,|$)`));
    return blocks[0] ?? null;
};

const keyframesOf = (source: string, name: string): string | null =>
    extractBlock(stripCssComments(source), new RegExp(`@keyframes\\s+${name}\\b`));

const hasMotionTokens = (tokensCss: string): boolean => {
    const clean = stripCssComments(tokensCss);
    return (
        /--ease-out-soft:\s*cubic-bezier\(0\.2,\s*0\.8,\s*0\.2,\s*1\)/.test(clean) &&
        /--ease-bounce:\s*cubic-bezier\(0\.3,\s*1\.6,\s*0\.5,\s*1\)/.test(clean) &&
        /--transition-fast:\s*120ms cubic-bezier\(0?\.4,\s*0,\s*0?\.2,\s*1\)/.test(clean) &&
        /--transition-base:\s*200ms cubic-bezier\(0?\.4,\s*0,\s*0?\.2,\s*1\)/.test(clean)
    );
};

const hasVoteAnatomy = (buttonSrc: string): boolean => {
    const clean = stripAstroComments(buttonSrc);
    const start = clean.indexOf('<button');
    const end = clean.indexOf('</button>');
    if (start < 0 || end <= start) return false;
    const markup = clean.slice(start, end);
    const paintFn = extractBlock(clean, /function paint\s*\(/);
    if (!paintFn) return false;
    return (
        /class="boost-chip"/.test(markup) &&
        /class="boost-arrow"/.test(markup) &&
        /class="boost-count"[^>]*data-boost-count-wrap/.test(markup) &&
        /class="boost-count-inner" data-boost-count/.test(markup) &&
        /class="boost-shine"/.test(markup) &&
        /class="boost-ring"/.test(markup) &&
        /class="boost-plus"[^>]*>\s*\+1\s*</.test(markup) &&
        /class="boost-sparks"/.test(markup) &&
        (markup.match(/<i><\/i>/g) ?? []).length === 8 &&
        !/>\s*Boost\s*</.test(markup) &&
        /aria-label=\{\s*`Boost \$\{slug\}, \$\{boosts\.toLocaleString\('en-US'\)\} votes/.test(clean) &&
        /setAttribute\(\s*'aria-label',\s*`Boost \$\{button\.dataset\.launch \?\? ''\}, \$\{votes\.toLocaleString\('en-US'\)\} votes/.test(
            paintFn,
        ) &&
        /aria-pressed=\{boosted \? 'true' : 'false'\}/.test(markup) &&
        /setAttribute\('aria-pressed', boosted \? 'true' : 'false'\)/.test(paintFn) &&
        /if \(result\.created\) celebrate\(button\);/.test(clean) &&
        (clean.match(/celebrate\(button\)/g) ?? []).length === 1 &&
        /is-dropping/.test(clean) &&
        /is-unvoting/.test(clean) &&
        /if \(direction < 0\) \{[\s\S]*?classList\.add\('is-unvoting'\)/.test(paintFn) &&
        !/method:\s*'DELETE'/.test(clean) &&
        !/\)\s*-\s*1/.test(clean)
    );
};

const hasVoteBeats = (primitivesCss: string): boolean => {
    const clean = stripCssComments(primitivesCss);
    const btn = ruleOf(clean, '.boost-button');
    const hover = extractBlock(clean, /@media \(hover:\s*hover\)/);
    const active = ruleOf(clean, '.boost-button:active');
    const settle = keyframesOf(clean, 'boost-settle');
    const arrowRule = ruleOf(clean, '.boost-button.is-celebrating .boost-arrow');
    const flick = keyframesOf(clean, 'boost-arrow-flick');
    const chipRule = ruleOf(clean, '.boost-button.is-celebrating .boost-chip');
    const wobble = keyframesOf(clean, 'boost-chip-wobble');
    const viewport = ruleOf(clean, '.boost-count');
    const rollRule = ruleOf(clean, '.boost-count.is-rolling .boost-count-inner');
    const roll = keyframesOf(clean, 'boost-count-roll');
    const dropRule = ruleOf(clean, '.boost-count.is-dropping .boost-count-inner');
    const drop = keyframesOf(clean, 'boost-count-drop');
    const unvoteRule = ruleOf(clean, '.boost-button.is-unvoting .boost-arrow');
    const unvote = keyframesOf(clean, 'boost-arrow-drop');
    const plusRule = ruleOf(clean, '.boost-button.is-celebrating .boost-plus');
    const plus = keyframesOf(clean, 'boost-vote-plus');
    const sparksRule = ruleOf(clean, '.boost-button.is-celebrating .boost-sparks i');
    const sparkBase = ruleOf(clean, '.boost-sparks i');
    const spark = keyframesOf(clean, 'boost-spark');
    const ringRule = ruleOf(clean, '.boost-button.is-celebrating .boost-ring');
    const ring = keyframesOf(clean, 'boost-ring');
    const shineRule = ruleOf(clean, '.boost-shine');
    const shine = keyframesOf(clean, 'boost-shine');
    if (
        !btn ||
        !hover ||
        !active ||
        !settle ||
        !arrowRule ||
        !flick ||
        !chipRule ||
        !wobble ||
        !viewport ||
        !rollRule ||
        !roll ||
        !dropRule ||
        !drop ||
        !unvoteRule ||
        !unvote ||
        !plusRule ||
        !plus ||
        !sparksRule ||
        !sparkBase ||
        !spark ||
        !ringRule ||
        !ring ||
        !shineRule ||
        !shine
    ) {
        return false;
    }
    const hoverBtn = ruleOf(hover, '.boost-button:hover');
    const hoverChip = ruleOf(hover, '.boost-button:hover .boost-chip');
    const hoverArrow = ruleOf(hover, '.boost-button:hover .boost-arrow');
    if (!hoverBtn || !hoverChip || !hoverArrow) return false;
    return (
        /flex-direction:\s*row/.test(btn) &&
        /min-width:\s*3\.5rem/.test(btn) &&
        /min-height:\s*2\.75rem/.test(btn) &&
        /border-radius:\s*var\(--radius-full\)/.test(btn) &&
        /position:\s*relative/.test(btn) &&
        /transition:[^;]*transform 0\.24s cubic-bezier\(0\.3,\s*1\.4,\s*0\.5,\s*1\)/.test(btn) &&
        /background-color 0\.22s/.test(btn) &&
        /box-shadow 0\.26s/.test(btn) &&
        /translateY\(-2px\)/.test(hoverBtn) &&
        /scale\(1\.08\)/.test(hoverChip) &&
        /var\(--color-accent-400\)/.test(hoverChip) &&
        /inset 0 1px/.test(hoverChip) &&
        /translateY\(-1\.5px\)/.test(hoverArrow) &&
        /transform:\s*scale\(0\.9\);/.test(active) &&
        /0%\s*\{\s*transform:\s*scale\(0\.9\)/.test(settle) &&
        /animation:[^;]*boost-arrow-flick 460ms cubic-bezier\(0\.3,\s*1\.5,\s*0\.5,\s*1\)/.test(arrowRule) &&
        /translateY\(-7px\) scale\(1\.15\)/.test(flick) &&
        /translateY\(1px\)/.test(flick) &&
        /animation:[^;]*boost-chip-wobble 460ms var\(--ease-bounce\)/.test(chipRule) &&
        /scale\(0?\.7\) rotate\(-8deg\)/.test(wobble) &&
        /scale\(1\.18\) rotate\(4deg\)/.test(wobble) &&
        /height:\s*1\.2em/.test(viewport) &&
        /overflow:\s*hidden/.test(viewport) &&
        /font-family:\s*var\(--font-mono\)/.test(viewport) &&
        /font-variant-numeric:\s*tabular-nums/.test(viewport) &&
        /animation:[^;]*boost-count-roll 280ms var\(--ease-out-soft\)/.test(rollRule) &&
        /from\s*\{\s*transform:\s*translateY\(100%\)/.test(roll) &&
        /animation:[^;]*boost-count-drop 280ms var\(--ease-out-soft\)/.test(dropRule) &&
        /from\s*\{\s*transform:\s*translateY\(-100%\)/.test(drop) &&
        /animation:[^;]*boost-arrow-drop 320ms cubic-bezier\(0\.3,\s*1\.4,\s*0\.5,\s*1\)/.test(unvoteRule) &&
        /translateY\(7px\)/.test(unvote) &&
        /animation:[^;]*boost-vote-plus 780ms var\(--ease-out-soft\)/.test(plusRule) &&
        /translateY\(-26px\)/.test(plus) &&
        /animation:[^;]*boost-spark 620ms var\(--ease-out-soft\)/.test(sparksRule) &&
        /background:\s*var\(--color-accent-700\)/.test(sparkBase) &&
        /rotate\(var\(--a\)\)/.test(spark) &&
        /translateY\(-34px\) scale\(0?\.3\)/.test(spark) &&
        /\.boost-sparks i:nth-child\(1\)\s*\{\s*--a:\s*0deg;\s*\}/.test(clean) &&
        /\.boost-sparks i:nth-child\(5\)\s*\{\s*--a:\s*180deg;\s*\}/.test(clean) &&
        /--a:\s*315deg/.test(clean) &&
        /animation:[^;]*boost-ring 520ms var\(--ease-out-soft\)/.test(ringRule) &&
        /scale\(1\.45\)/.test(ring) &&
        /animation:[^;]*boost-shine 5\.5s[^;]*infinite/.test(shineRule) &&
        /translateX\(-140%\) skewX\(-12deg\)/.test(shine) &&
        /translateX\(260%\) skewX\(-12deg\)/.test(shine) &&
        ['.boost-ring', '.boost-plus', '.boost-sparks'].every((sel) =>
            /pointer-events:\s*none/.test(ruleOf(clean, sel) ?? ''),
        )
    );
};

const hasPageInAndStagger = (layoutSrc: string, layoutStyle: string, primitivesCss: string): boolean => {
    const cleanLayout = stripAstroComments(layoutSrc);
    const cleanLayoutCss = stripCssComments(layoutStyle);
    const cleanPrim = stripCssComments(primitivesCss);
    const pageIn = ruleOf(cleanLayoutCss, '.page-in');
    const enter = keyframesOf(cleanLayoutCss, 'page-in');
    const allRows = extractCssRuleBlocks(cleanPrim, /^\.launch-rows > \*/);
    const rows = allRows.find((body) => body.includes('stagger-in')) ?? '';
    const staggerFrames = keyframesOf(cleanPrim, 'stagger-in');
    if (!pageIn || !enter || !rows || !staggerFrames) return false;
    return (
        /class="site-main page-in"/.test(cleanLayout) &&
        /animation:[^;]*page-in 0\.38s var\(--ease-out-soft\) backwards/.test(pageIn) &&
        /opacity:\s*0/.test(enter) &&
        /translateY\(8px\)/.test(enter) &&
        /animation:[^;]*stagger-in 0\.52s var\(--ease-out-soft\) backwards/.test(rows) &&
        /animation-delay:\s*calc\(var\(--i,\s*0\) \* 55ms\)/.test(rows) &&
        !/\.launch-rows > :nth-child\(1\) \{/.test(cleanPrim) &&
        /nth-child\(2\)[^{]*\{\s*--i:\s*1;/.test(cleanPrim) &&
        /nth-child\(20\)[^{]*\{\s*--i:\s*19/.test(cleanPrim) &&
        /translateY\(8px\)/.test(staggerFrames)
    );
};

const killsVoteReducedMotion = (primitivesCss: string, layoutStyle: string): boolean => {
    const primReduced =
        extractCssRuleBlocks(stripCssComments(primitivesCss), /^@media \(prefers-reduced-motion: reduce\)/).find((b) =>
            b.includes('is-celebrating'),
        ) ?? '';
    const layoutReduced =
        extractCssRuleBlocks(stripCssComments(layoutStyle), /^@media \(prefers-reduced-motion: reduce\)/).find((b) =>
            b.includes('.page-in'),
        ) ?? '';
    if (!primReduced || !layoutReduced) return false;
    const primInner = primReduced.slice(primReduced.indexOf('{') + 1, -1);
    const hoverChip = extractCssRuleBlocks(primInner, /\.boost-button:hover \.boost-chip/)[0] ?? '';
    const hoverArrow = extractCssRuleBlocks(primInner, /\.boost-button:hover \.boost-arrow/)[0] ?? '';
    return (
        [
            'is-celebrating',
            'boost-shine',
            'is-dropping',
            'is-unvoting',
            'launch-rows',
            'is-rolling',
            'is-settling',
        ].every((n) => primReduced.includes(n)) &&
        /animation:\s*none/.test(primReduced) &&
        /transform:\s*none/.test(hoverChip) &&
        /transform:\s*none/.test(hoverArrow) &&
        layoutReduced.includes('.page-in') &&
        /animation:\s*none/.test(layoutReduced)
    );
};

describe('motion tokens (§10.2)', () => {
    it('defines --ease-out-soft and --ease-bounce while preserving existing transition tokens', () => {
        assert.strictEqual(hasMotionTokens(tokens), true);
    });

    it('negative control: omitting --ease-bounce fails the motion tokens guard', () => {
        assert.strictEqual(hasMotionTokens(tokens.replace('--ease-bounce', '--ease-removed')), false);
    });
});

describe('vote anatomy (§6.2)', () => {
    it('renders chip, odometer count, reward layers, accessible labels, and no fake un-vote', () => {
        assert.strictEqual(hasVoteAnatomy(button), true);
    });

    it('negative control: celebrating twice or adding a fake DELETE un-vote fails the anatomy guard', () => {
        assert.strictEqual(hasVoteAnatomy(`${button}\n<script>fetch('/x', { method: 'DELETE' });</script>`), false);
        assert.strictEqual(hasVoteAnatomy(`${button}\n<script>celebrate(button);</script>`), false);
    });
});

describe('vote beats (§6.2 timings)', () => {
    it('carries every vote beat timing, keyframe, and pointer-events: none reward layer', () => {
        assert.strictEqual(hasVoteBeats(primitives), true);
    });

    it('negative control: dropping pointer-events: none from .boost-ring fails the vote beats guard', () => {
        const blocking = primitives.replace(/\.boost-ring\s*\{[^}]*\}/, '.boost-ring { position: absolute; }');
        assert.strictEqual(hasVoteBeats(blocking), false);
    });
});

describe('page-in and stagger (§6.1)', () => {
    it('mounts .page-in at 0.38s and staggers board rows by 55ms', () => {
        assert.strictEqual(hasPageInAndStagger(layoutAstro, layoutCss, primitives), true);
    });

    it('negative control: adding an explicit nth-child(1) --i rung fails the stagger guard', () => {
        assert.strictEqual(
            hasPageInAndStagger(layoutAstro, layoutCss, `${primitives}\n.launch-rows > :nth-child(1) { --i: 0; }`),
            false,
        );
    });
});

describe('reduced motion kills every new family', () => {
    it('stops celebrations, shine, rolls, drops, hover transforms, stagger, and page-in', () => {
        assert.strictEqual(killsVoteReducedMotion(primitives, layoutCss), true);
    });

    it('negative control: dropping .page-in from layout reduced-motion fails the guard', () => {
        assert.strictEqual(killsVoteReducedMotion(primitives, layoutCss.replace(/\.page-in/g, '.other')), false);
    });
});
