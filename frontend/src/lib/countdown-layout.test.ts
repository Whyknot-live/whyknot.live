/**
 * AUDIT-1213 B4 (SCR-28, /launches/upcoming 3/10): the per-launch countdown
 * timers wrapped unit-by-unit inside the half-width card cells and interleaved
 * across launches (`01 DAYS : 01 HRS : 03 DAYS : 01 HRS / 58 MIN : 58 MIN`),
 * and the light-theme numerals/separators used --color-primary
 * (= accent-100 #a5f0e9, 1.29:1 on white) far under 4.5:1.
 *
 * Seam (smallest honest): `.countdown-timer` never wraps anywhere, and the
 * upcoming board wraps each Countdown in `.upcoming-countdown`, whose scoped
 * rules give compact flex units (min-width <= 64px, flex 1 1 0) so each
 * launch's timer reads on one line inside its card. The scoped separator is
 * opaque, so the token-pair contrast math below is the painted contrast.
 * Light numerals take the strong accent step; the dark override keeps
 * --color-primary (accent-400 on the dark surface, pinned >= 4.5:1).
 * House pattern: node:test source/CSS pins; contrast math from token hex.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const tokensCss = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
const upcoming = readFileSync(new URL('../pages/launches/upcoming.astro', import.meta.url), 'utf8');

const lightBlock = tokensCss.match(/:root\s*\{([^}]*)\}/)?.[1] ?? '';
const darkBlock = tokensCss.match(/:root\[data-theme=["']?dark["']?\]\s*\{([^}]*)\}/)?.[1] ?? '';

function tokenRaw(name: string, theme: 'light' | 'dark'): string {
    const inBlock = (block: string) =>
        block.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([^;]+);`))?.[1]?.trim();
    return (theme === 'dark' ? inBlock(darkBlock) : undefined) ?? inBlock(lightBlock) ?? '';
}

type Rgb = { r: number; g: number; b: number };

function resolveHex(value: string, theme: 'light' | 'dark', depth = 0): Rgb {
    const v = value.trim();
    const ref = /^var\((--[\w-]+)\)$/.exec(v);
    if (ref && depth < 5) return resolveHex(tokenRaw(ref[1], theme), theme, depth + 1);
    const hex = /^#([0-9a-fA-F]{6})$/.exec(v);
    assert.ok(hex, `expected a hex token value, got: ${v}`);
    return {
        r: parseInt(hex[1].slice(0, 2), 16),
        g: parseInt(hex[1].slice(2, 4), 16),
        b: parseInt(hex[1].slice(4, 6), 16),
    };
}

const tokenRgb = (name: string, theme: 'light' | 'dark'): Rgb => resolveHex(tokenRaw(name, theme), theme);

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

/** Every `.countdown-timer { ... }` body in cascade order (the file defines it twice). */
const timerBodies = [...tokensCss.matchAll(/\.countdown-timer\s*\{([^}]*)\}/g)].map((m) => m[1]);
/** The enforce-solid-colour rule that paints numerals and separators (both themes). */
const painted = (dark: boolean): Rgb => {
    const re = dark
        ? /:root\[data-theme=["']?dark["']?\]\s+\.countdown-timer \.timer-number,\s*:root\[data-theme=["']?dark["']?\]\s+\.countdown-timer \.timer-separator\s*\{[^}]*color:\s*([^;]+);/
        : /\.countdown-timer \.timer-number,\s*\.countdown-timer \.timer-separator\s*\{[^}]*color:\s*([^;]+);/;
    const raw = tokensCss.match(re)?.[1];
    assert.ok(raw, `timer numeral colour rule not found (dark=${dark})`);
    return resolveHex(raw.replace(/!important.*$/, ''), dark ? 'dark' : 'light');
};
/** A scoped card rule body, e.g. `.upcoming-countdown .timer-unit { ... }`. */
const scopedBody = (selector: string): string => {
    const body = tokensCss.match(
        new RegExp(`\\.upcoming-countdown ${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`),
    )?.[1];
    assert.ok(body, `scoped rule .upcoming-countdown ${selector} not found`);
    return body;
};

describe('B4: a countdown timer never wraps unit-by-unit', () => {
    it('no .countdown-timer rule wraps (both definitions pin nowrap)', () => {
        assert.ok(timerBodies.length >= 2, 'expected both .countdown-timer definitions to still exist');
        for (const body of timerBodies) {
            assert.doesNotMatch(body, /flex-wrap:\s*wrap/, 'a wrapping timer interleaves across launches');
        }
        assert.ok(
            timerBodies.some((b) => /flex-wrap:\s*nowrap/.test(b)),
            'at least one .countdown-timer rule must pin nowrap',
        );
    });

    it('negative control: the pre-fix wrapping rule fails the no-wrap predicate', () => {
        const fixture = '.countdown-timer { display: flex; flex-wrap: wrap; }';
        assert.match(fixture, /flex-wrap:\s*wrap/);
    });

    it('the upcoming board wraps each Countdown in the scoped card class', () => {
        const wrapperAt = upcoming.indexOf('upcoming-countdown');
        const countdownAt = upcoming.indexOf('<Countdown');
        assert.ok(wrapperAt !== -1, 'upcoming.astro must scope the countdown wrapper');
        assert.ok(countdownAt !== -1 && wrapperAt < countdownAt, 'the scoped wrapper must wrap the Countdown');
    });

    it('card-scoped timer is nowrap with compact flex units', () => {
        const timer = scopedBody('.countdown-timer');
        assert.match(timer, /flex-wrap:\s*nowrap/);
        const unit = scopedBody('.timer-unit');
        assert.match(unit, /flex:\s*1\s+1\s+0/, 'units share the card width evenly instead of forcing wraps');
        const minWidth = unit.match(/min-width:\s*([0-9.]+)(px|rem)/);
        assert.ok(minWidth, 'scoped .timer-unit needs a compact min-width');
        const px = parseFloat(minWidth[1]) * (minWidth[2] === 'rem' ? 16 : 1);
        assert.ok(px <= 64, `scoped unit min-width ${px}px must be compact (<= 64px, was 120px)`);
    });

    it('card-scoped separators are opaque so the contrast pair is the painted pair', () => {
        assert.match(scopedBody('.timer-separator'), /opacity:\s*1/);
    });
});

describe('B4: timer numerals clear 4.5:1 in both themes (token-pair math)', () => {
    it('light numerals/separators clear 4.5:1 on the light surface', () => {
        const fg = painted(false);
        const on = ratio(fg, tokenRgb('--color-surface', 'light'));
        assert.ok(on >= 4.5, `light timer ratio ${on.toFixed(2)} must be >= 4.5 (was accent-100 on white, 1.29)`);
    });

    it('dark numerals/separators still clear 4.5:1 on the dark surface (no regression)', () => {
        const fg = painted(true);
        const on = ratio(fg, tokenRgb('--color-surface', 'dark'));
        assert.ok(on >= 4.5, `dark timer ratio ${on.toFixed(2)} must stay >= 4.5`);
    });

    it('negative control: the pre-fix light pair (accent-100 #a5f0e9 on white) fails the same predicate', () => {
        const WHITE = { r: 255, g: 255, b: 255 };
        assert.ok(ratio(resolveHex('#a5f0e9', 'light'), WHITE) < 4.5, 'the old light pair must not pass');
    });
});
