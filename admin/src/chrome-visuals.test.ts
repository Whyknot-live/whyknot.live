/**
 * Admin chrome/surfaces (AUDIT-1213 B6 / SCR-66..71, 13 Dec 2026): one
 * Logout in the nav flow (never position:fixed straddling the nav border),
 * one solid surface treatment on content pages in both themes
 * (var(--color-surface) + hairline var(--color-border), radius <=16px, no
 * backdrop-filter glass, no turquoise orb/particle dots), and solid
 * text-colour headings/stat numerals clearing 4.5:1 in both themes (the
 * shared gradient stops compute 1.29-2.94:1 on the light surface, so no
 * page keeps .gradient-text).
 *
 * Scope: AdminLayout nav + admin.css/admin-nav.css/submissions.css content
 * surfaces + heading markup. Queue rows (M10) and mail roundup spacing (B7)
 * are later units. Tokens are read, never edited (synced from frontend).
 * House pattern mirrors login-visuals.test.ts / queue-visuals.test.ts.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./styles/admin.css', import.meta.url), 'utf8');
const navCss = readFileSync(new URL('./styles/admin-nav.css', import.meta.url), 'utf8');
const submissionsCss = readFileSync(new URL('./styles/submissions.css', import.meta.url), 'utf8');
const layout = readFileSync(new URL('./layouts/AdminLayout.astro', import.meta.url), 'utf8');
const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8');
const mailCss = readFileSync(new URL('./styles/mail.css', import.meta.url), 'utf8');

const page = (name: string) => readFileSync(new URL(`./pages/${name}.astro`, import.meta.url), 'utf8');
const contentPages = ['dashboard', 'claims', 'submissions', 'reviews', 'comments', 'mail'];

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`));
    return match?.[1] ?? '';
}

const logoutBody = () => ruleBody(css, /\.logout-btn(?![\w:-])/);
const headerBody = () => ruleBody(css, /\.admin-header(?![\w:-])/);
const statCardBody = () => ruleBody(css, /\.stat-card(?![\w:-])/);
const statValueBody = () => ruleBody(css, /\.stat-value/);
const controlsBody = () => ruleBody(css, /\.dashboard-controls/);
const interestBody = () => ruleBody(css, /\.interest-card(?![\w-])/);
const tableBoxBody = () => ruleBody(css, /\.data-table-container/);
const navBody = () => ruleBody(navCss, /\.admin-nav(?![\w:-])/);
const headingBody = () => ruleBody(css, /\.admin-header h1/);

const inFlowLogout = (body: string) =>
    !/position\s*:\s*(fixed|absolute|sticky)/.test(body) && /margin-left\s*:\s*auto/.test(body);
const solidSurface = (body: string) =>
    /background\s*:\s*var\(--color-surface\)/.test(body) &&
    !/backdrop-filter/.test(body) &&
    !/rgba\(255,\s*255,\s*255/.test(body);

// ---- token resolution (read-only; tokens.css is synced, never edited here) ----
type Rgb = { r: number; g: number; b: number };
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
});
const DARK_FROM = tokens.indexOf(':root[data-theme=dark]');
const tokenHex = (name: string, dark = false): string => {
    const m =
        (dark ? tokens.slice(DARK_FROM) : tokens).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`)) ??
        tokens.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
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
const tokenOnToken = (fgToken: string, bgToken: string, dark = false): number =>
    ratio(hexRgb(tokenHex(fgToken, dark)), hexRgb(tokenHex(bgToken, dark)));

describe('B6: Logout lives in the nav flow, never fixed', () => {
    it('AdminLayout nav carries the single logoutBtn after the section links', () => {
        const nav = layout.match(/<nav id="adminNav"[\s\S]*?<\/nav>/)?.[0] ?? '';
        assert.match(nav, /href="\/mail">Mail<\/a>/, 'nav links present');
        assert.match(nav, /<button\s+id="logoutBtn"\s+class="logout-btn"\s+type="button"\s*>\s*Logout\s*<\/button>/);
        assert.ok(nav.indexOf('id="logoutBtn"') > nav.indexOf('href="/mail"'), 'logout follows the links in nav flow');
    });

    it('no content page renders its own logout button markup', () => {
        for (const name of contentPages) {
            assert.doesNotMatch(
                page(name),
                /<button id="logoutBtn" class="logout-btn"/,
                `${name} has no page-level logout button`,
            );
        }
    });

    it('.logout-btn is an in-flow right-aligned flex item (margin-left:auto, no fixed/absolute)', () => {
        assert.strictEqual(
            inFlowLogout(logoutBody()),
            true,
            '.logout-btn declares margin-left:auto and no fixed/absolute positioning',
        );
        assert.doesNotMatch(css, /\.logout-btn\s*\{[^}]*position\s*:\s*fixed/, 'base logout rule is not fixed');
    });

    it('negative control: the pre-fix fixed pill fails the in-flow check', () => {
        const fixture = `.logout-btn { position: fixed; top: 2rem; right: 2rem; z-index: 100; }`;
        assert.strictEqual(inFlowLogout(fixture), false, 'fixed pill must not pass');
    });

    it('nav right-clearance hack for the fixed pill is gone', () => {
        assert.doesNotMatch(navCss, /10rem|6\.5rem|clear of the fixed/);
        assert.match(navBody(), /padding\s*:\s*0\.75rem 2rem;/, 'equal side padding, no right clearance');
    });
});

describe('B6: one solid surface, no glass, no orbs on content pages', () => {
    it('zero backdrop-filter in admin content CSS (admin, nav, submissions)', () => {
        for (const [name, source] of [
            ['admin.css', css],
            ['admin-nav.css', navCss],
            ['submissions.css', submissionsCss],
        ] as const) {
            assert.doesNotMatch(source, /backdrop-filter/, `${name} carries no backdrop-filter`);
        }
    });

    it('no orb/particle selectors or markup remain', () => {
        assert.doesNotMatch(css, /floating-particles|\.particle[-_ ]|particleFloat/);
        for (const name of ['dashboard', 'claims', 'submissions']) {
            assert.doesNotMatch(page(name), /floating-particles|class="particle/, `${name} renders no particles`);
        }
    });

    it('content cards/controls/table/nav sit on the solid token surface with a hairline border', () => {
        for (const [name, body] of [
            ['.admin-header', headerBody()],
            ['.stat-card', statCardBody()],
            ['.dashboard-controls', controlsBody()],
            ['.interest-card', interestBody()],
            ['.data-table-container', tableBoxBody()],
        ] as const) {
            assert.strictEqual(solidSurface(body), true, `${name} is solid --color-surface, no glass`);
            assert.match(body, /border\s*:\s*1px solid var\(--color-border\)/, `${name} hairline border`);
        }
        assert.match(navBody(), /background\s*:\s*var\(--color-surface\)/);
        assert.match(navBody(), /border-bottom\s*:\s*1px solid var\(--color-border\)/);
        assert.doesNotMatch(css, /\.admin-header::before|\.stat-card::before/, 'gradient hairline ornaments deleted');
    });

    it('card radii resolve to <=16px tokens', () => {
        for (const [name, body] of [
            ['.admin-header', headerBody()],
            ['.stat-card', statCardBody()],
            ['.dashboard-controls', controlsBody()],
            ['.interest-card', interestBody()],
            ['.data-table-container', tableBoxBody()],
        ] as const) {
            const m = body.match(/border-radius\s*:\s*var\((--radius-[\w-]+)\)/);
            assert.ok(m, `${name} radius comes from a radius token`);
            assert.ok(tokenPx(m[1]) <= 16, `${name} ${m[1]} <=16px (got ${tokenPx(m[1])}px)`);
        }
    });

    it('negative control: the pre-fix glass card fails the solid-surface check', () => {
        const fixture = `.stat-card { background: rgba(255, 255, 255, 0.08); backdrop-filter: blur(20px); border: 1px solid rgba(255, 255, 255, 0.15); }`;
        assert.strictEqual(solidSurface(fixture), false, 'old glass card must not pass');
    });
});

describe('B6: headings and stat numerals are solid text colour, >=4.5:1 both themes', () => {
    it('no content page uses gradient-text (every stop fails on light, see control below)', () => {
        for (const name of contentPages) {
            assert.doesNotMatch(page(name), /gradient-text/, `${name} heading is solid text`);
        }
        assert.doesNotMatch(
            css,
            /(?:^|\n)\.gradient-text\s*\{|gradientFlow|statGradient/,
            'shared gradient-text/stat rules deleted from admin.css',
        );
    });

    it('.admin-header h1 declares the solid text token on the solid header surface, >=4.5:1 light+dark', () => {
        assert.match(headingBody(), /color\s*:\s*var\(--color-text\)/);
        assert.ok(
            tokenOnToken('--color-text', '--color-surface') >= 4.5,
            `light ${tokenOnToken('--color-text', '--color-surface').toFixed(2)}`,
        );
        assert.ok(
            tokenOnToken('--color-text', '--color-surface', true) >= 4.5,
            `dark ${tokenOnToken('--color-text', '--color-surface', true).toFixed(2)}`,
        );
    });

    it('mail heading inherits solid text on the page background, >=4.5:1 light+dark (B7 owns mail spacing, not this colour)', () => {
        assert.doesNotMatch(ruleBody(mailCss, /\.mail-head h1/), /gradient|background-clip/);
        assert.ok(
            tokenOnToken('--color-text', '--color-bg') >= 4.5,
            `light ${tokenOnToken('--color-text', '--color-bg').toFixed(2)}`,
        );
        assert.ok(
            tokenOnToken('--color-text', '--color-bg', true) >= 4.5,
            `dark ${tokenOnToken('--color-text', '--color-bg', true).toFixed(2)}`,
        );
    });

    it('.stat-value is solid text colour (no gradient clip), >=4.5:1 on the stat surface both themes', () => {
        assert.match(statValueBody(), /color\s*:\s*var\(--color-text\)/);
        assert.doesNotMatch(statValueBody(), /linear-gradient|background-clip|color\s*:\s*transparent/);
        assert.ok(
            tokenOnToken('--color-text', '--color-surface') >= 4.5,
            `light ${tokenOnToken('--color-text', '--color-surface').toFixed(2)}`,
        );
        assert.ok(
            tokenOnToken('--color-text', '--color-surface', true) >= 4.5,
            `dark ${tokenOnToken('--color-text', '--color-surface', true).toFixed(2)}`,
        );
    });

    it('negative control: every old gradient stop fails 4.5:1 on the light surface', () => {
        for (const stop of ['--color-accent-200', '--color-accent-300', '--color-blue-300', '--color-accent-100']) {
            assert.ok(tokenOnToken(stop, '--color-surface') < 4.5, `${stop} on light surface must not pass`);
        }
    });
});
