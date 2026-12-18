/**
 * Avatar initials contrast (judge row J-6, 12 Dec 2026): initials are small
 * bold text and need ≥4.5:1 against EVERY stop of the avatar gradient, in
 * both themes. Measured in browser before the fix: white on accent-400
 * #20c5b5 = 2.16:1 (light), near-black inverse on blue-500 = 4.20:1 (dark) —
 * both themes failed at least one stop. This guard resolves the live
 * .avatar rule (primitives.css, the cascade winner) against the token
 * values it references, per theme, and pins the minimum pair ≥ 4.5.
 * Source-level hex math, house pattern; browser probe numbers are in the
 * build receipt (`lane/research/avatar-contrast-build-2026-12-12.md`).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const primitives = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8');
const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');

type Rgb = { r: number; g: number; b: number };

const parseHex = (hex: string): Rgb => {
    const h = hex.replace('#', '');
    const full =
        h.length === 3
            ? h
                  .split('')
                  .map((c) => c + c)
                  .join('')
            : h;
    return {
        r: parseInt(full.slice(0, 2), 16),
        g: parseInt(full.slice(2, 4), 16),
        b: parseInt(full.slice(4, 6), 16),
    };
};

/** --var values from the FIRST light :root block and dark :root[data-theme] block only. */
function tokenMaps(css: string): { light: Map<string, string>; dark: Map<string, string> } {
    const blockAt = (from: number): string => {
        const open = css.indexOf('{', from);
        const close = css.indexOf('}', open);
        return open > -1 && close > open ? css.slice(open, close) : '';
    };
    const grab = (block: string) => {
        const map = new Map<string, string>();
        for (const m of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) map.set(m[1], m[2].trim());
        return map;
    };
    const darkAt = css.indexOf(':root[data-theme=dark]');
    return {
        light: grab(blockAt(css.indexOf(':root {'))),
        dark: darkAt > -1 ? grab(blockAt(darkAt)) : new Map(),
    };
}

const NAMED: Record<string, Rgb> = { white: { r: 255, g: 255, b: 255 }, black: { r: 0, g: 0, b: 0 } };

/** Resolve a colour token (hex, named, or var(--x) via the theme map) to rgb. */
function resolveColor(value: string, vars: Map<string, string>, seen = new Set<string>()): Rgb | null {
    const v = value.trim();
    if (/^#[0-9a-f]{3,8}$/i.test(v)) return parseHex(v.slice(0, v.length === 4 ? 4 : 7));
    if (NAMED[v]) return NAMED[v];
    const varMatch = v.match(/var\((--[\w-]+)\)/);
    if (varMatch && !seen.has(varMatch[1])) {
        seen.add(varMatch[1]);
        const inner = vars.get(varMatch[1]);
        return inner ? resolveColor(inner, vars, seen) : null;
    }
    return null;
}

const lum = (c: Rgb): number => {
    const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
};
const contrast = (a: Rgb, b: Rgb): number => {
    const l1 = lum(a),
        l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
};

/**
 * Minimum initials-vs-gradient contrast of the live .avatar rule, per theme.
 * Gradient stops and text colour are read from the rule; var() references
 * resolve through the token maps (dark falls back to light values).
 */
function minAvatarContrast(primitivesCss: string, tokensCss: string): { light: number; dark: number } {
    const body = (primitivesCss.match(/\.avatar\s*\{([^}]*)\}/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
    // Stops come from the background declaration only (its var() parens nest,
    // so a [^)]* gradient match would truncate at the first var close).
    const bgAt = body.indexOf('background:');
    const bgDecl = bgAt > -1 ? body.slice(bgAt, body.indexOf(';', bgAt)) : '';
    const stops = [...bgDecl.matchAll(/#[0-9a-f]{3,8}\b|var\(--[\w-]+\)/gi)].map((m) => m[0]);
    const colorValue = body.match(/(?:^|;)\s*color:\s*([^;]+);/)?.[1] ?? '';
    const maps = tokenMaps(tokensCss);
    const perTheme = (vars: Map<string, string>) => {
        const fg = resolveColor(colorValue, vars);
        const resolved = stops.map((s) => resolveColor(s, vars)).filter((c): c is Rgb => c !== null);
        if (!fg || resolved.length < stops.length || resolved.length === 0) return 0;
        return Math.min(...resolved.map((stop) => contrast(fg, stop)));
    };
    const mergedDark = new Map([...maps.light, ...maps.dark]);
    return { light: perTheme(maps.light), dark: perTheme(mergedDark) };
}

describe('avatar initials clear 4.5:1 against every gradient stop, both themes (J-6)', () => {
    it('light initials pass against both stops', () => {
        const { light } = minAvatarContrast(primitives, tokens);
        assert.ok(light >= 4.5, `light minimum contrast ${light.toFixed(2)} must be ≥ 4.5`);
    });

    it('dark initials pass against both stops (no theme flip below the floor)', () => {
        const { dark } = minAvatarContrast(primitives, tokens);
        assert.ok(dark >= 4.5, `dark minimum contrast ${dark.toFixed(2)} must be ≥ 4.5`);
    });

    it('negative control: the pre-fix inverse-on-token-gradient rule fails the same math', () => {
        const oldPrimitives = `.avatar {
    color: var(--color-text-inverse);
    background: linear-gradient(135deg, var(--color-accent-400), var(--color-blue-500));
}`;
        const { light, dark } = minAvatarContrast(oldPrimitives, tokens);
        assert.ok(light < 4.5, `white on #20c5b5 must fail (got ${light.toFixed(2)})`);
        assert.ok(dark < 4.5, `near-black on #2080b3 must fail (got ${dark.toFixed(2)})`);
    });
});
