/**
 * Mobile navigation drawer regression guards:
 * - Bounded viewport height (100vh fallback + 100dvh) with vertical scrolling
 *   and overscroll-behavior: contain so short viewports (e.g. 600x600) do not
 *   clip the bottom actions off-screen.
 * - 44px (2.75rem) minimum tap targets for drawer links and scoped drawer
 *   buttons (.mobile-nav .mobile-nav-btn overrides .theme-toggle in footer.css
 *   and .btn in tokens.css).
 * - Light-mode WCAG >= 4.5:1 text contrast on active/hover/focus drawer links
 *   and theme toggle hover/focus states, while preserving dark-mode accent-300.
 * - Theme-aware var(--color-border) hairline divider on .mobile-nav-cta.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const navCss = readFileSync(new URL('../styles/components/navigation.css', import.meta.url), 'utf8');
const tokensCss = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');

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

const over = (top: Rgb, alpha: number, bot: Rgb): Rgb => ({
    r: top.r * alpha + bot.r * (1 - alpha),
    g: top.g * alpha + bot.g * (1 - alpha),
    b: top.b * alpha + bot.b * (1 - alpha),
});

const TEAL = { r: 32, g: 197, b: 181 };

function ruleBody(css: string, selector: RegExp): string {
    return css.match(new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`, selector.flags))?.[1] ?? '';
}

describe('mobile navigation drawer scroll bounds', () => {
    it('constrains .mobile-nav height with 100vh fallback and 100dvh, plus vertical scroll containment', () => {
        const body = ruleBody(navCss, /^\.mobile-nav/m);
        assert.ok(body.length > 0, '.mobile-nav rule must exist');
        const vhIndex = body.indexOf('max-height: calc(100vh - 5.5rem);');
        const dvhIndex = body.indexOf('max-height: calc(100dvh - 5.5rem);');
        assert.ok(vhIndex !== -1, '.mobile-nav must define max-height: calc(100vh - 5.5rem) fallback');
        assert.ok(dvhIndex !== -1, '.mobile-nav must define max-height: calc(100dvh - 5.5rem)');
        assert.ok(vhIndex < dvhIndex, '100vh fallback must appear before 100dvh');
        assert.match(body, /overflow-y:\s*auto;/, '.mobile-nav must enable vertical scrolling');
        assert.match(body, /overscroll-behavior:\s*contain;/, '.mobile-nav must contain overscroll');
    });
});

describe('mobile navigation drawer 44px tap targets', () => {
    it('enforces 2.75rem (44px) flex-centered height on .mobile-nav-link', () => {
        const body = ruleBody(navCss, /^\.mobile-nav-link/m);
        assert.ok(body.length > 0, '.mobile-nav-link rule must exist');
        assert.match(body, /display:\s*flex;/);
        assert.match(body, /align-items:\s*center;/);
        assert.match(body, /min-height:\s*2\.75rem;/);
    });

    it('scopes .mobile-nav .mobile-nav-btn at (0,2,0) with 2.75rem min-height, auto height, and padding', () => {
        const body = ruleBody(navCss, /^\.mobile-nav\s+\.mobile-nav-btn/m);
        assert.ok(
            body.length > 0,
            '.mobile-nav .mobile-nav-btn scoped rule must exist to override .theme-toggle and .btn',
        );
        assert.match(body, /width:\s*100%;/);
        assert.match(body, /justify-content:\s*center;/);
        assert.match(body, /min-height:\s*2\.75rem;/);
        assert.match(body, /height:\s*auto;/);
        assert.match(body, /padding:\s*0\.625rem\s+1rem;/);
    });
});

describe('mobile navigation drawer contrast and hairline border token', () => {
    it('overrides light-mode interactive drawer text to var(--color-accent-600) and clears 4.5:1 contrast', () => {
        const lightOverrideMatch = navCss.match(
            /:root:not\(\[data-theme=["']?dark["']?\]\)\s+\.mobile-nav-link--active[\s\S]*?\{([^}]*)\}/,
        );
        assert.ok(
            lightOverrideMatch,
            'light-mode :root:not([data-theme=dark]) override rule for mobile drawer must exist',
        );
        const fullRule = lightOverrideMatch[0];
        const body = lightOverrideMatch[1];

        const normalizedRule = fullRule.replace(/\[data-theme=["']dark["']\]/g, '[data-theme=dark]');
        for (const requiredSelector of [
            ':root:not([data-theme=dark]) .mobile-nav-link--active',
            ':root:not([data-theme=dark]) .mobile-nav-link:hover',
            ':root:not([data-theme=dark]) .mobile-nav-link:focus-visible',
            ':root:not([data-theme=dark]) .mobile-nav .theme-toggle:hover',
            ':root:not([data-theme=dark]) .mobile-nav .theme-toggle:focus-visible',
        ]) {
            assert.ok(
                normalizedRule.includes(requiredSelector),
                `light override must include selector: ${requiredSelector}`,
            );
        }

        const lightColorToken = body.match(/color:\s*([^;]+);/)?.[1]?.trim() ?? '';
        assert.strictEqual(lightColorToken, 'var(--color-accent-600)');

        const activeBody = ruleBody(navCss, /^\.mobile-nav-link--active/m);
        const activeAlphaMatch = activeBody.match(/rgba\(32,\s*197,\s*181,\s*([0-9.]+)\)/);
        assert.ok(activeAlphaMatch, 'active drawer link teal wash alpha must exist');
        const activeAlpha = parseFloat(activeAlphaMatch[1]);

        const lightFg = resolveHex(lightColorToken, 'light');
        const lightBg = over(TEAL, activeAlpha, tokenRgb('--color-bg', 'light'));
        const lightRatio = ratio(lightFg, lightBg);
        assert.ok(lightRatio >= 4.5, `light active drawer link ratio ${lightRatio.toFixed(2)} must be >= 4.5`);

        // Dark mode keeps accent-300 and clears 4.5:1 on dark drawer background
        const darkColorToken = activeBody.match(/color:\s*([^;]+);/)?.[1]?.trim() ?? '';
        const darkFg = resolveHex(darkColorToken, 'dark');
        const darkBg = over(TEAL, activeAlpha, tokenRgb('--color-bg', 'dark'));
        const darkRatio = ratio(darkFg, darkBg);
        assert.ok(darkRatio >= 4.5, `dark active drawer link ratio ${darkRatio.toFixed(2)} must be >= 4.5`);

        // Negative control: pre-fix accent-300 on light active wash fails 4.5:1
        const preFixRatio = ratio(tokenRgb('--color-accent-300', 'light'), lightBg);
        assert.ok(preFixRatio < 4.5, `pre-fix light active ratio ${preFixRatio.toFixed(2)} must be < 4.5`);
    });

    it('uses var(--color-border) on .mobile-nav-cta instead of hardcoded translucent white', () => {
        const body = ruleBody(navCss, /^\.mobile-nav-cta/m);
        assert.ok(body.length > 0, '.mobile-nav-cta rule must exist');
        assert.match(body, /border-top:\s*1px\s+solid\s+var\(--color-border\);/);
        assert.doesNotMatch(body, /rgba\(255,\s*255,\s*255/);
    });
});
