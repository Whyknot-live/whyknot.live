/**
 * Guards the launch-board tab bar's current-tab marker (l47 self-review, 6 Dec 2026).
 *
 * `primitives.css` reserves a 2 px bottom border on every tab (transparent when idle) and colours
 * it on `[aria-current="page"]`, so the marker costs no layout shift. `design-system.css` loads
 * after it, and its `.tab { border: 0 }` reset zeroed that width at the same specificity - the
 * current tab then differed from its five neighbours by text colour alone, which is a colour-only
 * cue and fails 1.4.1 on six equal-weight labels. The fix removes the reset so primitives.css stays
 * the one owner of the border.
 *
 * These read the real stylesheets from disk with comments stripped, so a comment quoting a rule
 * cannot satisfy or fail them.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const components = new URL('../styles/components/', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, components), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

const primitives = read('primitives.css');
const designSystem = read('design-system.css');
const index = read('index.css');

/** Body of the first top-level `.tab { ... }` rule, or null. `.tab:hover`/`.tab[...]` do not match. */
function baseTabRule(css: string): string | null {
    const match = css.match(/(?:^|\n)\.tab\s*\{([^}]*)\}/);
    return match ? match[1] : null;
}

/** Body of the active-tab rule (both the aria-selected and aria-current selector forms). */
function activeTabRule(css: string): string | null {
    const match = css.match(
        /\.tab\[aria-selected=["']true["']\]\s*,\s*\.tab\[aria-current=["']page["']\]\s*\{([^}]*)\}/,
    );
    return match ? match[1] : null;
}

/** Body of the dark-theme active-tab override rule, or null. */
function darkActiveTabRule(css: string): string | null {
    const match = css.match(
        /:root\[data-theme=["']dark["']\]\s+\.tab\[aria-selected=["']true["']\]\s*,\s*:root\[data-theme=["']dark["']\]\s+\.tab\[aria-current=["']page["']\]\s*\{([^}]*)\}/,
    );
    return match ? match[1] : null;
}

/**
 * Any border reset that would zero the reserved marker width — shorthand or
 * any single side (F3: the old regex could not see `border-bottom: 0`).
 */
const BORDER_RESET =
    /(?:^|[;{\s])border(?:-width|-(?:bottom|top|left|right)(?:-width)?)?\s*:\s*(?:0(?:px|rem|em)?|none)\b/;

const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function tokenHex(block: string, name: string): string {
    const hex = block.match(new RegExp(`${name}\\s*:\\s*(#[0-9a-fA-F]{6})`))?.[1];
    assert.ok(hex, `tokens.css must define ${name} as a 6-digit hex`);
    return hex;
}

function luminance(hex: string): number {
    const channels = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
}

describe('launch-board tab marker', () => {
    it('loads primitives.css before design-system.css, as the marker depends on that order', () => {
        const first = index.search(/['"]\.\/primitives\.css['"]/);
        const later = index.search(/['"]\.\/design-system\.css['"]/);
        assert.ok(first !== -1 && later !== -1, 'both stylesheets are imported by components/index.css');
        assert.ok(first < later, 'primitives.css must load before design-system.css');
    });

    it('reserves a real 2px border on every tab, so the marker cannot shift layout', () => {
        const rule = baseTabRule(primitives);
        assert.ok(rule, 'primitives.css must own a base `.tab` rule');
        assert.match(
            rule,
            /border-bottom:\s*2px solid transparent/,
            'primitives.css `.tab` must reserve border-bottom: 2px solid transparent in both states',
        );
    });

    it('colours the marker without ever letting a later rule zero the border width', () => {
        const rule = baseTabRule(designSystem);
        if (rule) {
            assert.doesNotMatch(
                rule,
                BORDER_RESET,
                'design-system.css `.tab` resets the border to 0, which erases the current-tab marker; delete the reset and leave primitives.css the one owner',
            );
        }
        const active = activeTabRule(primitives);
        assert.ok(active, 'primitives.css must own the active-tab rule');
        assert.match(
            active,
            /border-bottom-color:\s*var\(--color-accent-600\)/,
            'the current tab must paint its reserved 2px border with accent-600 (3:1 on the light background)',
        );
    });

    it('overrides the marker to accent-400 in the dark theme', () => {
        const dark = darkActiveTabRule(primitives);
        assert.ok(dark, 'primitives.css must own a :root[data-theme="dark"] active-tab override');
        assert.match(
            dark,
            /border-bottom-color:\s*var\(--color-accent-400\)/,
            'in dark, accent-600 falls under 3:1, so the marker must switch to accent-400',
        );
    });

    it('keeps the marker at WCAG 3:1 against its page background in both themes', () => {
        const darkBlock = tokens.match(/:root\[data-theme="?dark"?\]\s*\{([^}]*)\}/)?.[1];
        assert.ok(darkBlock, 'tokens.css must define a dark ([data-theme=dark]) block');
        // Light --color-bg is its first occurrence in tokens.css (the :root scale).
        const lightBg = tokenHex(tokens, '--color-bg');
        const darkBg = tokenHex(darkBlock, '--color-bg');
        const accent600 = tokenHex(tokens, '--color-accent-600');
        const accent400 = tokenHex(tokens, '--color-accent-400');

        // The token the BASE rule actually paints with, resolved from the real rule.
        const active = activeTabRule(primitives);
        assert.ok(active, 'primitives.css must own the active-tab rule');
        const baseToken = active.match(/border-bottom-color:\s*var\((--color-accent-\d+)\)/)?.[1];
        assert.ok(baseToken, 'the base active rule must paint with an accent token');
        const baseHex = tokenHex(tokens, baseToken);
        const baseRatio = contrastRatio(baseHex, lightBg);
        assert.ok(
            baseRatio >= 3,
            `${baseToken} on the light background is ${baseRatio.toFixed(2)}:1, under the 3:1 non-text minimum`,
        );
        assert.ok(
            contrastRatio(accent600, lightBg) >= 3,
            `accent-600 on the light background must reach 3:1; got ${contrastRatio(accent600, lightBg).toFixed(2)}:1`,
        );
        assert.ok(
            contrastRatio(accent400, darkBg) >= 3,
            `accent-400 on the dark background must reach 3:1; got ${contrastRatio(accent400, darkBg).toFixed(2)}:1`,
        );
        assert.ok(
            Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 0.01,
            'sanity: black on white must compute to 21:1',
        );
    });

    it('fixture control: the border-reset regex sees a single-side reset, not the reserved border', () => {
        assert.match('border-bottom: 0;', BORDER_RESET, 'a border-bottom: 0 reset must match');
        assert.match('.tab { border-bottom: 0; }', BORDER_RESET, 'a reset inside a rule must match');
        assert.match('border-bottom-width: 0;', BORDER_RESET, 'a border-bottom-width: 0 reset must match');
        assert.match('border: 0px;', BORDER_RESET, 'a border: 0px reset must match');
        assert.doesNotMatch(
            'border-bottom: 2px solid transparent;',
            BORDER_RESET,
            'the reserved 2px transparent border must not match',
        );
        assert.doesNotMatch('border-bottom-width: 2px;', BORDER_RESET, 'a real 2px side width must not match');
    });
});
