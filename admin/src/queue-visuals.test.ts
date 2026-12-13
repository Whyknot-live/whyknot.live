/**
 * Admin queue visuals (judge rows J-1/J-9/J-4, 12 Dec 2026): the filter
 * <select> must fit its 0.95rem text in both themes (no half-height clip),
 * sit on a visible token surface in light as well as dark (no translucent
 * white vanishing on light), share one aligned row with the result count,
 * and Hide/Restore must be real ≥44px admin buttons (shared .control-button),
 * not browser-default boxes. Source guards over admin.css + comments.astro,
 * house pattern. The reviews page shares .filter-field/.result-count/
 * .control-button, so these pins also guard its identical benefit.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./styles/admin.css', import.meta.url), 'utf8');
const commentsPage = readFileSync(new URL('./pages/comments.astro', import.meta.url), 'utf8');
const reviewsPage = readFileSync(new URL('./pages/reviews.astro', import.meta.url), 'utf8');
const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8');

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`));
    return match?.[1] ?? '';
}

const selectBody = () => ruleBody(css, /\.filter-field select/);
const countBody = () => ruleBody(css, /\.result-count/);
const buttonBody = () => ruleBody(css, /\.control-button/);

const hasSelectSizing = (body: string) => /min-height:\s*3rem/.test(body) && /line-height:\s*1\.4/.test(body);

describe('J-1: the closed filter select fits its text on a visible surface', () => {
    it('pins min-height + line-height fitting the 0.95rem text', () => {
        assert.strictEqual(
            hasSelectSizing(selectBody()),
            true,
            'select rule carries min-height 3rem + line-height 1.4',
        );
    });

    it('uses token surface/border, never translucent white that vanishes on light', () => {
        assert.match(selectBody(), /background:\s*var\(--color-surface\)/);
        assert.match(selectBody(), /border:\s*1px solid var\(--color-border\)/);
        assert.doesNotMatch(selectBody(), /rgba\(255,\s*255,\s*255/, 'no white-alpha surface remains on the select');
    });

    it('negative control: the pre-fix select block fails the same sizing check', () => {
        const fixture = `.filter-field select {
  width: 100%;
  padding: 0.75rem 1rem;
  border: 1px solid rgba(255, 255, 255, 0.15);
  background: rgba(255, 255, 255, 0.06);
  appearance: none;
}`;
        assert.strictEqual(hasSelectSizing(fixture), false, 'the old clipped block must not pass');
        assert.doesNotMatch(fixture, /var\(--color-surface\)/);
    });
});

describe('J-9: the filter row aligns the count with the control', () => {
    it('pins result-count line-height + bottom padding matching the select text line', () => {
        assert.match(countBody(), /line-height:\s*1\.4/);
        assert.match(countBody(), /padding-bottom:\s*1\.5rem/);
    });
});

describe('J-4: Hide/Restore are real shared admin buttons', () => {
    it('pins .control-button at a ≥44px target with a focus-visible ring', () => {
        assert.match(buttonBody(), /min-height:\s*2\.75rem/);
        assert.match(css, /\.control-button:focus-visible\s*\{/);
    });

    it('the comments queue applies .control-button to its action buttons', () => {
        assert.match(commentsPage, /button\.className = 'control-button'/);
    });

    it('the reviews queue applies .control-button to Approve/Reject (FSA-04c)', () => {
        assert.match(
            reviewsPage,
            /button\.className = 'control-button'/,
            'reviews actionButton carries the shared class',
        );
    });

    it('negative control: an unstyled action button fails the class pin (FSA-04c)', () => {
        const fixture = `function actionButton(label) { const b = document.createElement('button'); b.type = 'button'; return b }`;
        assert.doesNotMatch(
            fixture,
            /button\.className = 'control-button'|b\.className = 'control-button'/,
            'the pre-fix reviews button must not pass',
        );
    });
});

// FSA-04c carry-out (contrast review §6.1), updated for AUDIT-1213 B6: the
// shared button's light text was accent-200 (#56e4d5) on a pale teal gradient
// wash — computed 1.26–1.45:1. B6 gives .control-button the same solid token
// surface as every content card (var(--color-surface), hover --color-surface-alt,
// text --color-text), so no light-only override remains and the text clears
// 4.5:1 on the surface it actually sits on, both themes. Token-pair calc
// mirroring frontend contrast-tokens.test.ts.
type Rgb = { r: number; g: number; b: number };
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
});
const tokenHex = (name: string, after = 0): string => {
    const m = tokens.slice(after).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `${name} token exists`);
    return m![1];
};
const luminance = ({ r, g, b }: Rgb): number => {
    const f = (c: number) => {
        c /= 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: Rgb, b: Rgb): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};
const DARK_FROM = tokens.indexOf('[data-theme=dark]');
const tokenHexDark = (name: string): string => {
    const m =
        tokens.slice(DARK_FROM).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`)) ??
        tokens.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `${name} token exists (dark or root fallback)`);
    return m![1];
};
// Solid surfaces the button actually sits on: base + hover, per theme.
const SURFACES = ['--color-surface', '--color-surface-alt'] as const;
const worstSolidRatio = (text: Rgb, dark: boolean): number =>
    Math.min(...SURFACES.map((s) => ratio(text, hexRgb(dark ? tokenHexDark(s) : tokenHex(s)))));

describe('FSA-04c: .control-button text clears 4.5:1 in both themes', () => {
    const baseToken = (): string => {
        const m = buttonBody().match(/color:\s*var\((--[\w-]+)\)/);
        assert.ok(m, '.control-button declares a token text colour');
        return m![1];
    };

    it('pins the solid surface treatment with no light-only text override', () => {
        assert.match(buttonBody(), /background:\s*var\(--color-surface\)/);
        assert.doesNotMatch(
            css,
            /:root:not\(\[data-theme=dark\]\) \.control-button/,
            'one treatment both themes: no light-only override',
        );
    });

    it('light text clears 4.5 on the solid surface incl. hover surface', () => {
        const text = hexRgb(tokenHex(baseToken()));
        assert.ok(
            worstSolidRatio(text, false) >= 4.5,
            `worst light ratio ${worstSolidRatio(text, false).toFixed(2)} >= 4.5`,
        );
    });

    it('dark text clears 4.5 on the dark solid surface incl. hover surface', () => {
        const text = hexRgb(tokenHexDark(baseToken()));
        assert.ok(
            worstSolidRatio(text, true) >= 4.5,
            `worst dark ratio ${worstSolidRatio(text, true).toFixed(2)} >= 4.5`,
        );
    });

    it('negative control: the pre-fix accent-200-on-light pair fails the same computation', () => {
        const pale = hexRgb(tokenHex('--color-accent-200'));
        assert.ok(worstSolidRatio(pale, false) < 4.5, 'accent-200 on the light surface must not pass');
    });
});

// Maker-replies review should-fix 2: the "Nothing here" empty state keyed on
// pending reviews only, contradicting pending maker replies beside it (frame
// 03). Source pin (house pattern): the empty branch must require BOTH lists
// empty, so a replies-only queue shows the reply table with no empty state.
describe('maker-replies: reviews empty state accounts for pending replies', () => {
    const guardsBothLists = (source: string) => /rows\.length === 0\s*&&\s*replyRows\.length === 0/.test(source);

    it('pins the empty state on reviews AND replies both being empty', () => {
        assert.strictEqual(guardsBothLists(reviewsPage), true, 'empty branch checks replyRows too');
    });

    it('negative control: the pre-fix reviews-only branch fails the same check', () => {
        const fixture = `if (rows.length === 0) { emptyState.style.display = 'block'; return; }`;
        assert.strictEqual(guardsBothLists(fixture), false, 'reviews-only guard must not pass');
    });
});
