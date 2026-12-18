/**
 * Admin opacity contrast guard: ensures steady-state muted text (.admin-header p)
 * and form placeholders (global input/textarea::placeholder and .form-input::placeholder)
 * render at full opacity (opacity: 1) so light-mode contrast stays >= 4.5:1.
 * Runs inside `admin` `bun run lint` via `bun test`.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const adminCss = readFileSync(new URL('./styles/admin.css', import.meta.url), 'utf8');
const tokensCss = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8');

const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

function opacitiesFor(css: string, selector: RegExp): number[] {
    const clean = stripComments(css);
    const ruleRe = new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`, 'gm');
    const values: number[] = [];
    for (const match of clean.matchAll(ruleRe)) {
        for (const op of match[1].matchAll(/(?<![\w-])opacity:\s*([0-9]*\.?[0-9]+)/g)) {
            values.push(parseFloat(op[1]));
        }
    }
    return values;
}

const hasExplicitFullPlaceholderOpacity = (css: string): boolean => {
    const values = opacitiesFor(css, /input::placeholder,\s*\n?\s*textarea::placeholder/);
    return values.length > 0 && values.every((v) => v >= 1);
};

const hasDimmedOpacity = (css: string, selector: RegExp): boolean => opacitiesFor(css, selector).some((v) => v < 1);

type Rgb = { r: number; g: number; b: number };
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
});
const DARK_FROM = tokensCss.search(/:root\[data-theme=["']?dark["']?\]/);
const tokenHex = (name: string, dark = false): string => {
    const m = (dark ? tokensCss.slice(DARK_FROM) : tokensCss).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `${name} token exists${dark ? ' (dark)' : ''}`);
    return m[1];
};
const over = (top: Rgb, alpha: number, bot: Rgb): Rgb => ({
    r: top.r * alpha + bot.r * (1 - alpha),
    g: top.g * alpha + bot.g * (1 - alpha),
    b: top.b * alpha + bot.b * (1 - alpha),
});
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

describe('admin muted text and placeholder opacity contrast guard', () => {
    it('synced tokens.css sets explicit opacity: 1 on global placeholders', () => {
        assert.strictEqual(
            hasExplicitFullPlaceholderOpacity(tokensCss),
            true,
            'admin/src/styles/tokens.css must explicitly declare opacity: 1 on input::placeholder, textarea::placeholder',
        );
    });

    it('admin.css does not dim .form-input::placeholder or .admin-header p below opacity 1', () => {
        assert.strictEqual(
            hasDimmedOpacity(adminCss, /\.form-input::placeholder/),
            false,
            '.form-input::placeholder must not apply opacity < 1',
        );
        assert.strictEqual(
            hasDimmedOpacity(adminCss, /\.admin-header\s+p/),
            false,
            '.admin-header p must not apply opacity < 1',
        );
    });

    it('muted text at full opacity clears 4.5:1 on admin surfaces in light and dark modes', () => {
        for (const dark of [false, true]) {
            const fg = hexRgb(tokenHex('--color-text-muted', dark));
            for (const bgName of ['--color-surface', '--color-bg'] as const) {
                const bg = hexRgb(tokenHex(bgName, dark));
                const r = ratio(over(fg, 1, bg), bg);
                assert.ok(
                    r >= 4.5,
                    `admin muted on ${bgName} (${dark ? 'dark' : 'light'}): ${r.toFixed(2)}:1 must be >= 4.5:1`,
                );
            }
        }
    });

    it('negative control: reintroducing opacity: 0.75 on ::placeholder or opacity: 0.8 on .admin-header p fails the guard', () => {
        const regressedPlaceholder =
            'input::placeholder,\ntextarea::placeholder {\n  color: var(--color-text-muted);\n  opacity: 0.75;\n}';
        assert.strictEqual(hasExplicitFullPlaceholderOpacity(regressedPlaceholder), false);

        const regressedHeader = '.admin-header p {\n  opacity: 0.8;\n  color: var(--color-text-muted);\n}';
        assert.strictEqual(hasDimmedOpacity(regressedHeader, /\.admin-header\s+p/), true);

        const fgLight = hexRgb(tokenHex('--color-text-muted', false));
        const surfaceLight = hexRgb(tokenHex('--color-surface', false));
        assert.ok(ratio(over(fgLight, 0.8, surfaceLight), surfaceLight) < 4.5);
    });
});
