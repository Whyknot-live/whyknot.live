/**
 * Admin login visuals (AUDIT-1213 B5 / SCR-65, 13 Dec 2026): the login route
 * must sit on the shared token system — solid surface, hairline border,
 * radius <=16px, knot mark (not the filled check tile), a heading in solid
 * text colour clearing 4.5:1 on the card surface in both themes, and one
 * aligned form column (label above a full-width input; the submit button
 * the same width). No glass (backdrop-filter), no floating orbs, no
 * gradient heading text on this route.
 *
 * Scope: pins cover the login markup (pages/index.astro) and the login
 * slice of admin.css (between the LOGIN PAGE STYLES and DASHBOARD STYLES
 * banners). The shared `.gradient-text` rule and the dashboard glass cards
 * stay for B6/M9 — they are other pages' scope, not this route's. Tokens
 * are read, never edited here (synced from frontend).
 * House pattern mirrors queue-visuals.test.ts.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./styles/admin.css', import.meta.url), 'utf8');
const loginPage = readFileSync(new URL('./pages/index.astro', import.meta.url), 'utf8');
const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8');

const loginStart = css.indexOf('LOGIN PAGE STYLES');
const loginEnd = css.indexOf('DASHBOARD STYLES');
assert.ok(loginStart >= 0 && loginEnd > loginStart, 'login/dashboards css banners exist');
const loginCss = css.slice(loginStart, loginEnd);

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`));
    return match?.[1] ?? '';
}

const cardBody = () => ruleBody(loginCss, /\.login-card(?![\w:-])/);
const containerBody = () => ruleBody(loginCss, /\.login-container/);
const headingBody = () => ruleBody(loginCss, /\.login-card h1/);
const formGroupBody = () => ruleBody(loginCss, /\.login-card \.form-group/);
const inputBody = () => ruleBody(loginCss, /(?:^|\n)\.form-input(?![\w-])/);
const buttonBody = () => ruleBody(loginCss, /\.btn-primary(?![\w-])/);
const errorBody = () => ruleBody(loginCss, /\.error-message/);

// ---- token resolution (read-only; tokens.css is synced, never edited here) ----
type Rgb = { r: number; g: number; b: number };
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
});
const DARK_FROM = tokens.search(/:root\[data-theme=["']?dark["']?\]/);
const tokenHex = (name: string, dark = false): string => {
    const m = (dark ? tokens.slice(DARK_FROM) : tokens).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `${name} token exists${dark ? ' (dark)' : ''}`);
    return m![1];
};
const tokenPx = (name: string): number => {
    const m = tokens.match(new RegExp(`${name}:\\s*([0-9.]+)px`));
    assert.ok(m, `${name} token exists`);
    return parseFloat(m![1]);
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

const solidCard = (body: string) =>
    /background:\s*var\(--color-surface\)/.test(body) &&
    /border:\s*1px solid var\(--color-border\)/.test(body) &&
    !/backdrop-filter/.test(body);
const columnForm = (body: string) => /flex-direction:\s*column/.test(body);

describe('B5: login route carries no glass, orbs or gradient heading', () => {
    it('markup has no orb / gradient-text / check-tile', () => {
        assert.doesNotMatch(loginPage, /floating-orbs|class="orb|gradient-text/);
        assert.doesNotMatch(loginPage, /M12 2C6\.48/, 'filled check-tile svg is gone');
        assert.match(loginPage, /<h1>Admin Login<\/h1>/, 'heading is plain solid text');
    });

    it('markup shows the knot mark at display size', () => {
        assert.match(loginPage, /logo-y-knot-transparent\.png/);
        assert.match(loginPage, /<img[^>]*width="48"[^>]*height="48"/);
    });

    it('login css has no backdrop-filter and no orb rules anywhere in admin.css', () => {
        assert.doesNotMatch(loginCss, /backdrop-filter/, 'no glass on the login route styles');
        assert.doesNotMatch(
            css,
            /floating-orbs|\.orb[- ]|orbFloat|backgroundFlow/,
            'login-only orb/glow rules deleted from admin.css',
        );
        assert.doesNotMatch(loginCss, /logoPulse/, 'pulsing glow tile animation gone');
    });

    it('negative control: the pre-fix glass card fails the solid-surface check', () => {
        const fixture = `.login-card { background: rgba(255, 255, 255, 0.08); backdrop-filter: blur(32px); border: 1px solid rgba(255, 255, 255, 0.15); border-radius: clamp(1.5rem, 3vw, 2.5rem); }`;
        assert.strictEqual(solidCard(fixture), false, 'old glass card must not pass');
    });
});

describe('B5: login card is a solid token surface, radius <=16px', () => {
    it('pins token surface + hairline border on .login-card', () => {
        assert.strictEqual(
            solidCard(cardBody()),
            true,
            '.login-card uses --color-surface / --color-border, no backdrop-filter',
        );
    });

    it('pins the card radius token at <=16px', () => {
        const m = cardBody().match(/border-radius:\s*var\((--radius-[\w-]+)\)/);
        assert.ok(m, '.login-card radius comes from a radius token');
        assert.ok(tokenPx(m![1]) <= 16, `${m[1]} resolves to <=16px (got ${tokenPx(m[1])}px)`);
    });

    it('login container is the plain token background (no glow layers)', () => {
        assert.match(containerBody(), /background:\s*var\(--color-bg\)/);
        assert.doesNotMatch(containerBody(), /background-image|gradient-radial|animation:/);
    });
});

describe('B5: heading solid text clears 4.5:1 on the card surface, both themes', () => {
    const headingToken = (): string => {
        const m = headingBody().match(/color:\s*var\((--[\w-]+)\)/);
        assert.ok(m, '.login-card h1 declares a token text colour');
        return m![1];
    };
    const surfaceToken = (): string => {
        const m = cardBody().match(/background:\s*var\((--[\w-]+)\)/);
        assert.ok(m, '.login-card background is a token surface');
        return m![1];
    };

    it('light: heading token on surface token clears 4.5:1', () => {
        const fg = hexRgb(tokenHex(headingToken()));
        const bg = hexRgb(tokenHex(surfaceToken()));
        assert.ok(ratio(fg, bg) >= 4.5, `light heading ratio ${ratio(fg, bg).toFixed(2)} >= 4.5`);
    });

    it('dark: heading token on surface token clears 4.5:1', () => {
        const fg = hexRgb(tokenHex(headingToken(), true));
        const bg = hexRgb(tokenHex(surfaceToken(), true));
        assert.ok(ratio(fg, bg) >= 4.5, `dark heading ratio ${ratio(fg, bg).toFixed(2)} >= 4.5`);
    });

    it('negative control: the old bright accent word fails on the light surface', () => {
        const pale = hexRgb(tokenHex('--color-accent-200'));
        const lightSurface = hexRgb(tokenHex('--color-surface'));
        assert.ok(ratio(pale, lightSurface) < 4.5, 'accent-200 on the light surface must not pass');
    });
});

describe('B5: one aligned form column (label above, input and button full width)', () => {
    it('label sits above the input in the markup', () => {
        const labelAt = loginPage.indexOf('for="password"');
        const inputAt = loginPage.indexOf('id="password"');
        assert.ok(labelAt >= 0 && inputAt > labelAt, 'label precedes input in the form group');
    });

    it('the form group is a column, never the shared flex row', () => {
        assert.strictEqual(
            columnForm(formGroupBody()),
            true,
            '.login-card .form-group declares flex-direction: column',
        );
        assert.match(ruleBody(loginCss, /\.form-label/), /display:\s*block/);
    });

    it('negative control: the shared row form-group fails the column check', () => {
        const fixture = `.form-group { display: flex; gap: 1rem; align-items: stretch; }`;
        assert.strictEqual(columnForm(fixture), false, 'tokens flex-row must not pass as a column');
    });

    it('input is full-width on the token input surface, no glass', () => {
        assert.match(inputBody(), /width:\s*100%/);
        assert.match(inputBody(), /background:\s*var\(--input-bg\)/);
        assert.doesNotMatch(inputBody(), /backdrop-filter/);
    });

    it('input and button share the same control height', () => {
        assert.match(ruleBody(loginCss, /\.login-card \.form-input/), /height:\s*var\(--input-height-lg\)/);
        assert.match(buttonBody(), /height:\s*var\(--input-height-lg\)/);
    });

    it('submit button is the same width as the input, on the token primary', () => {
        assert.match(buttonBody(), /width:\s*100%/);
        assert.match(buttonBody(), /background:\s*var\(--btn-primary-bg\)/);
        assert.doesNotMatch(buttonBody(), /linear-gradient\(|backdrop-filter|animation:/);
    });

    it('error message is a solid token surface, no glass', () => {
        assert.doesNotMatch(errorBody(), /backdrop-filter/);
        assert.match(errorBody(), /background:\s*var\(--color-error-container\)/);
    });
});
