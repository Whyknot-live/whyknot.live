/**
 * Pill offset + disabled wash guards (judge rows J-13/J-14, 12 Dec 2026).
 *
 * J-13: the fixed nav pill (measured bottom edge 76px at probe) must never
 * cover an anchored/scrolled-to heading — html scroll-padding-top must be
 * at least the pill's height + breathing room (5.5rem = 88px). Sponsor and
 * launch pages share this one offset; no page-local patches.
 *
 * J-14: disabled washing must not stack. Before: light placeholder
 * rgba(0,0,0,0.45) × input:disabled opacity 0.5 = effective alpha 0.225,
 * measured 1.71:1 in browser. Floor pinned here: effective placeholder
 * alpha (light alpha × disabled opacity) ≥ 0.50 — the probe-measured
 * legibility floor for the example-format text (disabled controls are
 * WCAG-exempt; this is readability, not a 4.5 claim). .btn:disabled
 * opacity likewise ≥ 0.85 so CTA copy is not halved-away.
 * Source guards, house pattern. Colour tokens outside these lines belong
 * to the parallel contrast unit and are not touched here.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const navCss = readFileSync(new URL('../styles/components/navigation.css', import.meta.url), 'utf8');
const tokensCss = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
const formsCss = readFileSync(new URL('../styles/components/forms.css', import.meta.url), 'utf8');

/** Body of the first rule whose selector matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`));
    return match?.[1] ?? '';
}

/** html scroll-padding-top in rem, or null when absent. */
function scrollPaddingRem(css: string): number | null {
    const m = ruleBody(css, /html/).match(/scroll-padding-top:\s*([\d.]+)rem/);
    return m ? Number(m[1]) : null;
}

/** Effective light placeholder alpha: light rgba alpha × input:disabled opacity. */
function effectivePlaceholderAlpha(css: string): number {
    const lightRule = ruleBody(css, /:root:not\(\[data-theme=["']?dark["']?\]\) \.form-input::placeholder/);
    const alpha = lightRule.match(/rgba\(0,\s*0,\s*0,\s*([\d.]+)\)/)?.[1];
    const disabledOpacity = ruleBody(css, /input:disabled/).match(/opacity:\s*([\d.]+)/)?.[1];
    if (alpha === undefined || disabledOpacity === undefined) return 0;
    return Number(alpha) * Number(disabledOpacity);
}

/** .btn:disabled opacity from the forms stylesheet (the cascade winner). */
function btnDisabledOpacity(css: string): number {
    const m = ruleBody(css, /\.btn:disabled/).match(/opacity:\s*([\d.]+)/);
    return m ? Number(m[1]) : 0;
}

describe('J-13: anchored headings clear the fixed pill', () => {
    it('html scroll-padding-top covers the measured 76px pill bottom plus breathing room', () => {
        const rem = scrollPaddingRem(navCss);
        assert.ok(rem !== null, 'navigation.css sets html scroll-padding-top');
        assert.ok(rem * 16 >= 88, `scroll-padding ${rem}rem must be ≥ 88px (pill bottom 76px + breathing)`);
    });

    it('negative control: no scroll-padding (the pre-fix state) fails the same check', () => {
        assert.strictEqual(scrollPaddingRem('html { color: red; }'), null);
        assert.strictEqual(
            scrollPaddingRem('html { scroll-padding-top: 4rem; }') !== null &&
                (scrollPaddingRem('html { scroll-padding-top: 4rem; }') ?? 0) * 16 >= 88,
            false,
        );
    });
});

describe('J-14: disabled washing does not stack', () => {
    it('effective light placeholder alpha clears the 0.50 legibility floor', () => {
        const effective = effectivePlaceholderAlpha(tokensCss);
        assert.ok(effective >= 0.5, `effective alpha ${effective.toFixed(3)} must be ≥ 0.50 (was 0.225 at 1.71:1)`);
    });

    it('the CTA disabled opacity is at least 0.85 (no halved copy)', () => {
        assert.ok(btnDisabledOpacity(formsCss) >= 0.85);
    });

    it('negative control: the double-wash fixture (0.45 × 0.5) fails the floor', () => {
        const fixture = `
:root:not([data-theme=dark]) .form-input::placeholder { color: rgba(0, 0, 0, 0.45); }
input:disabled { opacity: 0.5; }
`;
        assert.ok(effectivePlaceholderAlpha(fixture) < 0.5, 'the old stacked wash must not pass');
        assert.strictEqual(btnDisabledOpacity('.btn:disabled { opacity: 0.5; }'), 0.5);
        assert.ok(btnDisabledOpacity('.btn:disabled { opacity: 0.5; }') < 0.85);
    });
});
