/**
 * Contrast family (judge rows J-2/J-5/J-15, 12 Dec 2026): token pairs that
 * render as text must clear WCAG 4.5:1, computed here from the token hex at
 * source. J-2: light accent-300 text (#2fddcc) is 1.70:1 on white — the nav
 * active pill and admin table headers must use the light-safe accent step.
 * J-5/J-15: the dark link token is blue-300 (via --color-link), not the blue
 * anchor the judge calculated from — these pins hold the measured-dark pairs
 * (link on dark bg and on dark surface) above 4.5 so they cannot regress.
 * Browser computed colours are probed separately in the capture probe
 * (lane/captures/contrast/dom-probe.json); this guard is the source-level
 * tripwire. House pattern: node:test source guards.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const tokensCss = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
const navCss = readFileSync(new URL('../styles/components/navigation.css', import.meta.url), 'utf8');
const adminCss = readFileSync(new URL('../../../admin/src/styles/admin.css', import.meta.url), 'utf8');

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
const WHITE = { r: 255, g: 255, b: 255 };
const BLACK = { r: 0, g: 0, b: 0 };

/**
 * Resolves a CSS color value including hex, named white/black, `var(--...)`,
 * and `color-mix(in srgb, <c1> <pct>%, <c2>)` (with `transparent` composited
 * over `backdrop`).
 */
function resolveColor(value: string, theme: 'light' | 'dark', backdrop?: Rgb, depth = 0): Rgb {
    const v = value.trim();
    if (v === 'white') return WHITE;
    if (v === 'black') return BLACK;
    if (v === 'transparent') {
        assert.ok(backdrop, 'transparent color-mix requires a backdrop surface');
        return backdrop;
    }
    const ref = /^var\((--[\w-]+)\)$/.exec(v);
    if (ref && depth < 6) return resolveColor(tokenRaw(ref[1], theme), theme, backdrop, depth + 1);

    const mix = /^color-mix\(\s*in\s+srgb\s*,\s*(.+?)\s+(\d+(?:\.\d+)?)%\s*,\s*(.+?)\s*\)$/.exec(v);
    if (mix && depth < 6) {
        const pct = parseFloat(mix[2]) / 100;
        const c1 = resolveColor(mix[1], theme, backdrop, depth + 1);
        const c2 = resolveColor(mix[3], theme, backdrop, depth + 1);
        return over(c1, pct, c2);
    }

    return resolveHex(v, theme, depth);
}

/** The colour a rule paints text, preferring a light-only override when present. */
function paintedColor(css: string, baseSelector: RegExp, lightOverride: RegExp, theme: 'light' | 'dark'): Rgb {
    if (theme === 'light') {
        const overridden = css.match(new RegExp(`${lightOverride.source}[^{]*\\{[^}]*color:\\s*([^;]+);`))?.[1];
        if (overridden) return resolveHex(overridden, 'light');
    }
    const base = css.match(new RegExp(`${baseSelector.source}[^{]*\\{[^}]*color:\\s*([^;]+);`))?.[1];
    assert.ok(base, `no colour found for ${baseSelector.source}`);
    return resolveHex(base, theme);
}

const alphaOf = (css: string, pattern: RegExp): number => {
    const m = css.match(pattern);
    assert.ok(m, `alpha source not found: ${pattern.source}`);
    return parseFloat(m[1]);
};

describe('J-2: light accent text clears 4.5:1 (nav pill + admin headers)', () => {
    it('nav active pill text is light-safe over its washed pill background', () => {
        const fg = paintedColor(
            navCss,
            /\.nav-link--active/,
            /:root:not\(\[data-theme=["']?dark["']?\]\)\s+\.nav-link--active/,
            'light',
        );
        const activeRule = navCss.match(/\.nav-link--active\s*\{([^}]*)\}/)?.[1] ?? '';
        const alphas = [...activeRule.matchAll(/rgba\(32,\s*197,\s*181,\s*([0-9.]+)\)/g)].map((m) => parseFloat(m[1]));
        assert.ok(alphas.length > 0, 'pill wash stops found in the active rule');
        const bg = over(TEAL, alphas.reduce((a, b) => a + b, 0) / alphas.length, tokenRgb('--color-bg', 'light'));
        assert.ok(ratio(fg, bg) >= 4.5, `nav active ratio ${ratio(fg, bg).toFixed(2)} must be >= 4.5`);
    });

    it('admin table header text clears 4.5:1 over the solid container surface, light-safe + dark', () => {
        // B6 (Dec 2026): .data-table-container is now the opaque solid token
        // var(--color-surface) (admin/src/styles/admin.css:485), not the pre-B6
        // rgba(255,255,255,<alpha>) wash over --color-bg. The thead teal wash
        // (admin.css:500) still sits on that surface, so the effective header
        // background is the wash over the resolved surface token.
        const containerBg = adminCss.match(/\.data-table-container\s*\{[^}]*background:\s*([^;]+);/)?.[1]?.trim() ?? '';
        // Negative-control mechanism: the container background must be a single
        // opaque token reference. A revert to a translucent rgba(...) wash
        // (alpha<1) fails this predicate, so the pin reds structurally instead
        // of silently recomputing contrast over whatever shows through.
        const isOpaqueSolidToken = (v: string): boolean => /^var\(--[\w-]+\)$/.test(v);
        assert.ok(
            isOpaqueSolidToken(containerBg),
            `admin table container background must be an opaque solid token (var(--…)), got: ${containerBg} — a translucent rgba(…, alpha<1) wash fails here`,
        );
        assert.ok(
            !isOpaqueSolidToken('rgba(255, 255, 255, 0.08)'),
            'negative control: the pre-B6 translucent wash fails the opaque-solid-token predicate',
        );
        const surfaceToken = containerBg.match(/^var\((--[\w-]+)\)$/)?.[1];
        assert.ok(surfaceToken, `container background token not found in: ${containerBg}`);
        const theadAlpha = alphaOf(
            adminCss,
            /\.data-table thead\s*\{\s*background:\s*rgba\(32,\s*197,\s*181,\s*([0-9.]+)\)/,
        );
        for (const theme of ['light', 'dark'] as const) {
            const fg = paintedColor(
                adminCss,
                /\.data-table th/,
                /:root:not\(\[data-theme=["']?dark["']?\]\)\s+\.data-table th/,
                theme,
            );
            const bg = over(TEAL, theadAlpha, tokenRgb(surfaceToken, theme));
            assert.ok(
                ratio(fg, bg) >= 4.5,
                `admin th (${theme}) ratio ${ratio(fg, bg).toFixed(2)} over ${surfaceToken} + thead wash must be >= 4.5`,
            );
        }
    });

    it('negative control: the judge pair (accent-300 on white, 1.70:1) fails the same predicate', () => {
        assert.ok(ratio(resolveHex('#2fddcc', 'light'), WHITE) < 4.5, 'the pre-fix pair must not pass');
        assert.ok(ratio(resolveHex('#127167', 'light'), WHITE) >= 4.5, 'the light-safe step itself passes on white');
    });
});

describe('J-5/J-15: dark link and info tokens hold >= 4.5:1 across all dark surface tiers', () => {
    const DARK_SURFACES = [
        '--color-bg',
        '--color-surface',
        '--color-surface-alt',
        '--color-surface-container-high',
        '--color-surface-container-highest',
    ] as const;

    const infoBgRaw = tokenRaw('--color-info-bg', 'dark');
    const infoBgMatch = infoBgRaw.match(/color-mix\(in srgb,\s*var\((--[\w-]+)\)\s*(\d+(?:\.\d+)?)%,\s*transparent\)/);
    const compositeInfoBg = (surface: (typeof DARK_SURFACES)[number]): Rgb => {
        assert.ok(infoBgMatch, `expected color-mix token for dark --color-info-bg, got: ${infoBgRaw}`);
        return over(tokenRgb(infoBgMatch[1], 'dark'), parseFloat(infoBgMatch[2]) / 100, tokenRgb(surface, 'dark'));
    };

    const adminHoverRowBg = (): Rgb => {
        const hoverAlpha = alphaOf(
            adminCss,
            /\.data-table tbody tr:hover\s*\{\s*background:\s*rgba\(32,\s*197,\s*181,\s*([0-9.]+)\)/,
        );
        return over(TEAL, hoverAlpha, tokenRgb('--color-surface', 'dark'));
    };

    it('dark --color-link and --color-link-hover clear 4.5:1 on every dark surface tier and hovered admin rows', () => {
        const link = tokenRgb('--color-link', 'dark');
        const linkHover = tokenRgb('--color-link-hover', 'dark');
        for (const surface of DARK_SURFACES) {
            const bg = tokenRgb(surface, 'dark');
            assert.ok(
                ratio(link, bg) >= 4.5,
                `dark --color-link on ${surface}: ${ratio(link, bg).toFixed(2)} must be >= 4.5`,
            );
            assert.ok(
                ratio(linkHover, bg) >= 4.5,
                `dark --color-link-hover on ${surface}: ${ratio(linkHover, bg).toFixed(2)} must be >= 4.5`,
            );
        }
        const hoveredRow = adminHoverRowBg();
        assert.ok(
            ratio(link, hoveredRow) >= 4.5,
            `dark --color-link on hovered admin row: ${ratio(link, hoveredRow).toFixed(2)} must be >= 4.5`,
        );
        assert.ok(
            ratio(linkHover, hoveredRow) >= 4.5,
            `dark --color-link-hover on hovered admin row: ${ratio(linkHover, hoveredRow).toFixed(2)} must be >= 4.5`,
        );
    });

    it('dark --color-info clears 4.5:1 over composited --color-info-bg on every dark surface tier', () => {
        const info = tokenRgb('--color-info', 'dark');
        for (const surface of DARK_SURFACES) {
            const bg = compositeInfoBg(surface);
            assert.ok(
                ratio(info, bg) >= 4.5,
                `dark --color-info on --color-info-bg over ${surface}: ${ratio(info, bg).toFixed(2)} must be >= 4.5`,
            );
        }
    });

    it('light --color-link regression pin: still clears 4.5:1 on light bg', () => {
        assert.ok(ratio(tokenRgb('--color-link', 'light'), tokenRgb('--color-bg', 'light')) >= 4.5);
    });

    it('negative control: previous --color-blue-300 (#3a9fd8) fails on elevated dark surfaces, hovered admin rows, and composited --color-info-bg', () => {
        const prevBlue300 = tokenRgb('--color-blue-300', 'dark');
        assert.ok(
            ratio(prevBlue300, tokenRgb('--color-surface-alt', 'dark')) < 4.5,
            'blue-300 fails on --color-surface-alt',
        );
        assert.ok(
            ratio(prevBlue300, tokenRgb('--color-surface-container-highest', 'dark')) < 4.5,
            'blue-300 fails on --color-surface-container-highest',
        );
        assert.ok(ratio(prevBlue300, adminHoverRowBg()) < 4.5, 'blue-300 fails on hovered admin table row');
        assert.ok(
            ratio(prevBlue300, compositeInfoBg('--color-surface')) < 4.5,
            'blue-300 fails on composited --color-info-bg over --color-surface',
        );
        assert.ok(
            ratio(prevBlue300, compositeInfoBg('--color-surface-alt')) < 4.5,
            'blue-300 fails on composited --color-info-bg over --color-surface-alt',
        );
        assert.ok(
            ratio(prevBlue300, compositeInfoBg('--color-surface-container-highest')) < 4.5,
            'blue-300 fails on composited --color-info-bg over --color-surface-container-highest',
        );
    });

    it('negative control: the judge’s assumed anchor pair (#0B72B0 on dark bg, 3.29:1) fails the same predicate', () => {
        assert.ok(ratio(resolveHex('#0B72B0', 'dark'), tokenRgb('--color-bg', 'dark')) < 4.5);
    });
});

describe('dark CTA buttons hold >= 4.5:1 at rest and hover (pill-disabled carry-out)', () => {
    // Button tokens live in their own :root blocks (light :847-ish, dark :902-ish in
    // source order: light-main, dark-main, light-buttons, dark-buttons). Resolve in
    // cascade order: dark prefers the dark button/main blocks, light the button block.
    const rootBlocks = [...tokensCss.matchAll(/:root(?:\[data-theme=["']?dark["']?\])?\s*\{([^}]*)\}/g)].map(
        (m) => m[1],
    );
    const inBlock = (block: string | undefined, name: string) =>
        block?.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([^;]+);`))?.[1]?.trim();

    function btnTokenRaw(name: string, theme: 'light' | 'dark'): string {
        const [lightMain, darkMain, lightBtn, darkBtn] = [rootBlocks[0], rootBlocks[1], rootBlocks[2], rootBlocks[3]];
        const value =
            theme === 'dark'
                ? (inBlock(darkBtn, name) ??
                  inBlock(darkMain, name) ??
                  inBlock(lightBtn, name) ??
                  inBlock(lightMain, name))
                : (inBlock(lightBtn, name) ?? inBlock(lightMain, name));
        assert.ok(value, `button token ${name} (${theme}) not found`);
        return value;
    }
    const btnRgb = (name: string, theme: 'light' | 'dark'): Rgb => resolveHex(btnTokenRaw(name, theme), theme);

    /** Alpha of a `color-mix(in srgb, var(--x) NN%, transparent)` token value. */
    const mixAlpha = (name: string, theme: 'light' | 'dark'): number => {
        const m = btnTokenRaw(name, theme).match(/(\d+(?:\.\d+)?)%/);
        assert.ok(m, `${name} should be a color-mix percentage, got: ${btnTokenRaw(name, theme)}`);
        return parseFloat(m[1]) / 100;
    };

    it('dark primary button text clears 4.5:1 on its rest and hover fills', () => {
        const fg = btnRgb('--btn-primary-fg', 'dark');
        assert.ok(
            ratio(fg, btnRgb('--btn-primary-bg', 'dark')) >= 4.5,
            `dark primary rest ratio ${ratio(fg, btnRgb('--btn-primary-bg', 'dark')).toFixed(2)} must be >= 4.5`,
        );
        assert.ok(
            ratio(fg, btnRgb('--btn-primary-bg-hover', 'dark')) >= 4.5,
            `dark primary hover ratio ${ratio(fg, btnRgb('--btn-primary-bg-hover', 'dark')).toFixed(2)} must be >= 4.5`,
        );
    });

    it('dark ghost button text clears 4.5:1 at rest and hover over bg and surface', () => {
        const fg = btnRgb('--btn-ghost-fg', 'dark');
        const accent300 = tokenRgb('--color-accent-300', 'dark');
        for (const stop of ['--btn-ghost-bg', '--btn-ghost-bg-hover'] as const) {
            const a = mixAlpha(stop, 'dark');
            for (const behind of ['--color-bg', '--color-surface'] as const) {
                const bg = over(accent300, a, tokenRgb(behind, 'dark'));
                assert.ok(ratio(fg, bg) >= 4.5, `${stop} over ${behind}: ${ratio(fg, bg).toFixed(2)} must be >= 4.5`);
            }
        }
    });

    it('dark info button text clears 4.5:1 on its rest and hover fills', () => {
        const fg = btnRgb('--btn-info-fg', 'dark');
        const rest = resolveColor(btnTokenRaw('--btn-info-bg', 'dark'), 'dark');
        const hover = resolveColor(btnTokenRaw('--btn-info-bg-hover', 'dark'), 'dark');
        assert.ok(ratio(fg, rest) >= 4.5, `dark info rest ratio ${ratio(fg, rest).toFixed(2)} must be >= 4.5`);
        assert.ok(ratio(fg, hover) >= 4.5, `dark info hover ratio ${ratio(fg, hover).toFixed(2)} must be >= 4.5`);
    });

    it('light primary button pairs stay >= 4.5:1 (regression pin)', () => {
        const fg = btnRgb('--btn-primary-fg', 'light');
        assert.ok(ratio(fg, btnRgb('--btn-primary-bg', 'light')) >= 4.5, 'light primary rest');
        assert.ok(ratio(fg, btnRgb('--btn-primary-bg-hover', 'light')) >= 4.5, 'light primary hover');
    });

    it('negative control: white on accent-400 (2.16:1, the carry-out ceiling) fails the same predicate', () => {
        assert.ok(
            ratio(WHITE, tokenRgb('--color-accent-400', 'dark')) < 4.5,
            'the pre-fix dark primary pair must not pass',
        );
    });
});

describe('M13 (AUDIT-1213): card-tagline body role + ghost/outline buttons hold >= 4.5:1', () => {
    // SCR-41/42/49 measured at HEAD: a whole-card anchor paints .card-tagline in the
    // link-blue (generic `a` rule) — dark blue-300 on dark surface is 4.60:1, the
    // audit's "near-invisible blue-on-dark-green". Body copy must take the muted
    // role instead: 7.66:1 dark / 6.25:1 light on surface (token math below).
    // SCR-47/48: ghost fg (accent-700 light) measures 8.38:1 and plain outline fg
    // (--color-on-secondary, blue-700 light) 8.19:1 — pinned, not re-coloured.
    // The featured pricing card (data-tone=accent) painted its outline buttons via
    // the accent-card link rule at accent-600: 4.53:1 on the accent-100 gradient
    // stop — too thin to ship; the light-scoped accent-700 step below restores margin.
    const primitivesCss = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8');

    // Button tokens live in their own :root blocks after the main/dark blocks;
    // resolve in cascade order (same order note as the dark-CTA describe above).
    const allRootBlocks = [...tokensCss.matchAll(/:root(?:\[data-theme=["']?dark["']?\])?\s*\{([^}]*)\}/g)].map(
        (m) => m[1],
    );
    const blockVal = (block: string | undefined, name: string) =>
        block?.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([^;]+);`))?.[1]?.trim();
    function btnRaw(name: string, theme: 'light' | 'dark'): string {
        const [lightMain, darkMain, lightBtn, darkBtn] = [
            allRootBlocks[0],
            allRootBlocks[1],
            allRootBlocks[2],
            allRootBlocks[3],
        ];
        const value =
            theme === 'dark'
                ? (blockVal(darkBtn, name) ??
                  blockVal(darkMain, name) ??
                  blockVal(lightBtn, name) ??
                  blockVal(lightMain, name))
                : (blockVal(lightBtn, name) ?? blockVal(lightMain, name));
        assert.ok(value, `button token ${name} (${theme}) not found`);
        return value;
    }
    const btnRgbM13 = (name: string, theme: 'light' | 'dark'): Rgb => resolveHex(btnRaw(name, theme), theme);
    const mixPct = (name: string, theme: 'light' | 'dark'): number => {
        const m = btnRaw(name, theme).match(/(\d+(?:\.\d+)?)%/);
        assert.ok(m, `${name} should be a color-mix percentage, got: ${btnRaw(name, theme)}`);
        return parseFloat(m[1]) / 100;
    };

    it('card-tagline body text takes the muted role, >= 4.5:1 on surface and bg in both themes', () => {
        const rule = primitivesCss.match(/^\.card-tagline\s*\{([^}]*)\}/m)?.[1] ?? '';
        const painted = rule.match(/color:\s*([^;]+);/)?.[1]?.trim() ?? '';
        assert.strictEqual(
            painted,
            'var(--color-text-muted)',
            'base .card-tagline rule must paint body copy muted, not inherited link-blue',
        );
        for (const theme of ['light', 'dark'] as const) {
            const fg = tokenRgb('--color-text-muted', theme);
            for (const behind of ['--color-surface', '--color-bg'] as const) {
                const r = ratio(fg, tokenRgb(behind, theme));
                assert.ok(r >= 4.5, `muted tagline (${theme}) on ${behind}: ${r.toFixed(2)} must be >= 4.5`);
            }
        }
    });

    it('ghost button text clears 4.5:1 in light at rest and hover (regression pin)', () => {
        const fg = btnRgbM13('--btn-ghost-fg', 'light');
        const accent500 = tokenRgb('--color-accent-500', 'light');
        for (const stop of ['--btn-ghost-bg', '--btn-ghost-bg-hover'] as const) {
            const a = mixPct(stop, 'light');
            for (const behind of ['--color-surface', '--color-bg'] as const) {
                const bg = over(accent500, a, tokenRgb(behind, 'light'));
                assert.ok(
                    ratio(fg, bg) >= 4.5,
                    `${stop} over ${behind} (light): ${ratio(fg, bg).toFixed(2)} must be >= 4.5`,
                );
            }
        }
    });

    it('plain outline button text (--color-on-secondary) clears 4.5:1 in both themes', () => {
        const outlineRule = tokensCss.match(/^\.btn-outline\s*\{([^}]*)\}/m)?.[1] ?? '';
        const fgToken = outlineRule.match(/--btn-fg:\s*var\((--[\w-]+)\)/)?.[1] ?? '';
        assert.strictEqual(fgToken, '--color-on-secondary', 'outline buttons paint via the solid on-secondary token');
        for (const theme of ['light', 'dark'] as const) {
            const fg = tokenRgb('--color-on-secondary', theme);
            for (const behind of ['--color-surface', '--color-bg'] as const) {
                const r = ratio(fg, tokenRgb(behind, theme));
                assert.ok(r >= 4.5, `outline fg (${theme}) on ${behind}: ${r.toFixed(2)} must be >= 4.5`);
            }
        }
    });

    it('featured accent-card outline buttons take the solid accent-700 step in light (>= 4.5 on both gradient stops), dark unchanged', () => {
        const override =
            tokensCss.match(
                /:root:not\(\[data-theme=["']?dark["']?\]\)\s+\.card\[data-tone=["']?accent["']?\]\s+\.btn-outline\s*\{([^}]*)\}/,
            )?.[1] ?? '';
        const painted = override.match(/color:\s*var\((--[\w-]+)\)/)?.[1] ?? '';
        assert.strictEqual(
            painted,
            '--color-accent-700',
            'light accent-card outline buttons must override the accent-600 link rule with accent-700',
        );
        const fg = tokenRgb('--color-accent-700', 'light');
        for (const stop of ['--color-accent-50', '--color-accent-100'] as const) {
            const r = ratio(fg, tokenRgb(stop, 'light'));
            assert.ok(r >= 4.5, `accent-700 on ${stop} (light gradient stop): ${r.toFixed(2)} must be >= 4.5`);
        }
        // Dark unchanged: scaffold pins the dark outline pair (white on surface) still holding.
        assert.ok(
            ratio(tokenRgb('--color-on-secondary', 'dark'), tokenRgb('--color-surface', 'dark')) >= 4.5,
            'dark outline fg on dark surface unchanged',
        );
    });

    it('negative control: the pre-fix pale pair (accent-300 on accent-100, 1.32:1) fails the same predicate', () => {
        assert.ok(ratio(tokenRgb('--color-accent-300', 'light'), tokenRgb('--color-accent-100', 'light')) < 4.5);
        assert.ok(
            ratio(tokenRgb('--color-accent-600', 'light'), tokenRgb('--color-accent-100', 'light')) < 5.0,
            'the thin 4.53:1 accent-600 margin must not pass as the fixed state',
        );
    });
});

describe('dark accent text does not regress', () => {
    it('dark nav active keeps the bright accent step over its pill wash', () => {
        const fg = paintedColor(
            navCss,
            /\.nav-link--active/,
            /:root:not\(\[data-theme=["']?dark["']?\]\)\s+\.nav-link--active/,
            'dark',
        );
        const activeRule = navCss.match(/\.nav-link--active\s*\{([^}]*)\}/)?.[1] ?? '';
        const alphas = [...activeRule.matchAll(/rgba\(32,\s*197,\s*181,\s*([0-9.]+)\)/g)].map((m) => parseFloat(m[1]));
        const bg = over(TEAL, alphas.reduce((a, b) => a + b, 0) / alphas.length, tokenRgb('--color-bg', 'dark'));
        assert.ok(ratio(fg, bg) >= 4.5, `dark nav active ratio ${ratio(fg, bg).toFixed(2)} must stay >= 4.5`);
    });
});

describe('steady-state muted text and placeholders keep full opacity (>= 4.5:1 both themes)', () => {
    const footerCss = readFileSync(new URL('../styles/components/footer.css', import.meta.url), 'utf8');
    const blogCss = readFileSync(new URL('../styles/components/blog.css', import.meta.url), 'utf8');
    const waitlistCss = readFileSync(new URL('../styles/components/waitlist.css', import.meta.url), 'utf8');
    const primitivesCss = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8');
    const adminTokensCss = readFileSync(new URL('../../../admin/src/styles/tokens.css', import.meta.url), 'utf8');

    const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

    /** All numeric opacity declarations found inside rules whose selector matches `selector`. */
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

    it('global input::placeholder and textarea::placeholder explicitly declare opacity: 1 in frontend and admin tokens', () => {
        assert.strictEqual(
            hasExplicitFullPlaceholderOpacity(tokensCss),
            true,
            'frontend/src/styles/tokens.css must set opacity: 1 on input::placeholder, textarea::placeholder (overrides Firefox 0.54 default)',
        );
        assert.strictEqual(
            hasExplicitFullPlaceholderOpacity(adminTokensCss),
            true,
            'admin/src/styles/tokens.css must stay synced with opacity: 1 on global placeholders',
        );
    });

    it('blocks opacity < 1 on steady-state muted text and placeholder rules across frontend and admin', () => {
        const guarded: Array<[string, string, RegExp]> = [
            ['footer.css .footer-tagline-small', footerCss, /\.footer-tagline-small/],
            ['tokens.css .form-note', tokensCss, /^\.form-note/],
            ['waitlist.css .form-note', waitlistCss, /^\.form-note/],
            ['blog.css .blog-card-readtime', blogCss, /\.blog-card-readtime/],
            [
                'waitlist.css .waitlist-form .form-input::placeholder',
                waitlistCss,
                /\.waitlist-form\s+\.form-input::placeholder/,
            ],
            ['primitives.css .scan-bar input::placeholder', primitivesCss, /\.scan-bar\s+input::placeholder/],
            ['admin.css .form-input::placeholder', adminCss, /\.form-input::placeholder/],
            ['admin.css .admin-header p', adminCss, /\.admin-header\s+p/],
        ];
        for (const [label, css, selector] of guarded) {
            assert.strictEqual(
                hasDimmedOpacity(css, selector),
                false,
                `${label} must not apply opacity < 1 (dimming muted text drops light-mode contrast below 4.5:1)`,
            );
        }
    });

    it('alpha-composited contrast of muted text tokens clears 4.5:1 on light and dark surfaces at opacity 1', () => {
        const placeholderAlpha = opacitiesFor(tokensCss, /input::placeholder,\s*\n?\s*textarea::placeholder/)[0] ?? 0;
        assert.strictEqual(placeholderAlpha, 1, 'placeholder alpha must be 1');
        for (const theme of ['light', 'dark'] as const) {
            for (const fgToken of ['--color-text-muted', '--color-on-surface-variant'] as const) {
                const fg = tokenRgb(fgToken, theme);
                for (const bgToken of ['--color-bg', '--color-surface', '--color-surface-container-low'] as const) {
                    const bg = tokenRgb(bgToken, theme);
                    const composited = over(fg, placeholderAlpha, bg);
                    const r = ratio(composited, bg);
                    assert.ok(
                        r >= 4.5,
                        `${fgToken} at opacity ${placeholderAlpha} over ${bgToken} (${theme}): ${r.toFixed(2)}:1 must be >= 4.5:1`,
                    );
                }
            }
        }
    });

    it('negative control: reintroducing opacity: 0.75 on ::placeholder or opacity: 0.8 on .footer-tagline-small fails the guard', () => {
        const regressedPlaceholder =
            'input::placeholder,\ntextarea::placeholder {\n  color: var(--color-text-muted);\n  opacity: 0.75;\n}';
        assert.strictEqual(
            hasExplicitFullPlaceholderOpacity(regressedPlaceholder),
            false,
            'opacity: 0.75 on global ::placeholder must fail the explicit full-opacity guard',
        );
        const mutedLight = tokenRgb('--color-text-muted', 'light');
        const surfaceLight = tokenRgb('--color-surface', 'light');
        assert.ok(
            ratio(over(mutedLight, 0.75, surfaceLight), surfaceLight) < 4.5,
            'opacity: 0.75 on light --color-text-muted over --color-surface drops below 4.5:1',
        );

        const regressedFooterTagline = '.footer-tagline-small {\n  opacity: 0.8;\n  font-style: italic;\n}';
        assert.strictEqual(
            hasDimmedOpacity(regressedFooterTagline, /\.footer-tagline-small/),
            true,
            'opacity: 0.8 on .footer-tagline-small must trip the dimmed-opacity guard',
        );
        const bgLight = tokenRgb('--color-bg', 'light');
        assert.ok(
            ratio(over(mutedLight, 0.8, bgLight), bgLight) < 4.5,
            'opacity: 0.8 on light --color-text-muted over --color-bg drops below 4.5:1',
        );
    });
});

describe('dark translucent token mixes and status button hover stops hold >= 4.5:1', () => {
    const allRootBlocks = [...tokensCss.matchAll(/:root(?:\[data-theme=["']?dark["']?\])?\s*\{([^}]*)\}/g)].map(
        (m) => m[1],
    );
    const blockVal = (block: string | undefined, name: string) =>
        block?.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([^;]+);`))?.[1]?.trim();

    function btnTokenRaw(name: string, theme: 'light' | 'dark'): string {
        const [lightMain, darkMain, lightBtn, darkBtn] = [
            allRootBlocks[0],
            allRootBlocks[1],
            allRootBlocks[2],
            allRootBlocks[3],
        ];
        const value =
            theme === 'dark'
                ? (blockVal(darkBtn, name) ??
                  blockVal(darkMain, name) ??
                  blockVal(lightBtn, name) ??
                  blockVal(lightMain, name))
                : (blockVal(lightBtn, name) ?? blockVal(lightMain, name));
        assert.ok(value, `button token ${name} (${theme}) not found`);
        return value;
    }

    const accentCardRestRaw =
        tokensCss.match(/^\.card\[data-tone=["']?accent["']?\]\s*\{[^}]*background:\s*([^;]+);/m)?.[1]?.trim() ?? '';
    const accentCardHoverRaw =
        tokensCss.match(/^\.card\[data-tone=["']?accent["']?\]:hover\s*\{[^}]*background:\s*([^;]+);/m)?.[1]?.trim() ??
        '';

    it('dark ghost button clears 4.5:1 at rest and hover over bg, surface, and .card[data-tone=accent] (rest and hover)', () => {
        assert.ok(accentCardRestRaw, '.card[data-tone=accent] background rule must exist');
        assert.ok(accentCardHoverRaw, '.card[data-tone=accent]:hover background rule must exist');

        const fg = resolveColor(btnTokenRaw('--btn-ghost-fg', 'dark'), 'dark');
        const backdrops: Array<[string, Rgb]> = [
            ['--color-bg', tokenRgb('--color-bg', 'dark')],
            ['--color-surface', tokenRgb('--color-surface', 'dark')],
            ['.card[data-tone=accent]', resolveColor(accentCardRestRaw, 'dark')],
            ['.card[data-tone=accent]:hover', resolveColor(accentCardHoverRaw, 'dark')],
        ];

        for (const stop of ['--btn-ghost-bg', '--btn-ghost-bg-hover'] as const) {
            const rawStop = btnTokenRaw(stop, 'dark');
            for (const [label, backdrop] of backdrops) {
                const bg = resolveColor(rawStop, 'dark', backdrop);
                const r = ratio(fg, bg);
                assert.ok(r >= 4.5, `${stop} over ${label}: ${r.toFixed(2)} must be >= 4.5`);
            }
        }
    });

    it('dark status buttons (success, warning, danger, info) clear 4.5:1 at rest and hover', () => {
        const statuses = ['success', 'warning', 'danger', 'info'] as const;
        for (const status of statuses) {
            const fg = resolveColor(btnTokenRaw(`--btn-${status}-fg`, 'dark'), 'dark');
            for (const stop of [`--btn-${status}-bg`, `--btn-${status}-bg-hover`] as const) {
                const bg = resolveColor(btnTokenRaw(stop, 'dark'), 'dark');
                const r = ratio(fg, bg);
                assert.ok(r >= 4.5, `${stop} vs --btn-${status}-fg (dark): ${r.toFixed(2)} must be >= 4.5`);
            }
        }
    });

    it('dark translucent status backgrounds clear 4.5:1 over bg, bg-alt, surface, and surface-alt', () => {
        const pairs = [
            ['--color-success', '--color-success-bg'],
            ['--color-warning', '--color-warning-bg'],
            ['--color-danger', '--color-danger-bg'],
        ] as const;
        const surfaces = ['--color-bg', '--color-bg-alt', '--color-surface', '--color-surface-alt'] as const;

        for (const [fgToken, bgToken] of pairs) {
            const fg = tokenRgb(fgToken, 'dark');
            const bgRaw = tokenRaw(bgToken, 'dark');
            for (const surface of surfaces) {
                const bg = resolveColor(bgRaw, 'dark', tokenRgb(surface, 'dark'));
                const r = ratio(fg, bg);
                assert.ok(r >= 4.5, `${fgToken} on ${bgToken} over ${surface} (dark): ${r.toFixed(2)} must be >= 4.5`);
            }
        }
    });

    it('negative controls: pre-fix dark ghost, status button, and translucent status mixes fail 4.5:1', () => {
        // Pre-fix dark ghost: accent-150 on 25%/28% accent-300 over .card[data-tone=accent]
        const oldGhostFg = tokenRgb('--color-accent-150', 'dark');
        const accentCardRest = resolveColor(accentCardRestRaw, 'dark');
        const accentCardHover = resolveColor(accentCardHoverRaw, 'dark');
        const oldGhostRest = resolveColor(
            'color-mix(in srgb, var(--color-accent-300) 25%, transparent)',
            'dark',
            accentCardRest,
        );
        const oldGhostHover = resolveColor(
            'color-mix(in srgb, var(--color-accent-300) 28%, transparent)',
            'dark',
            accentCardHover,
        );
        assert.ok(ratio(oldGhostFg, oldGhostRest) < 4.5, 'pre-fix dark ghost rest on accent card must fail 4.5:1');
        assert.ok(
            ratio(oldGhostFg, oldGhostHover) < 4.5,
            'pre-fix dark ghost hover on hovered accent card must fail 4.5:1',
        );

        // Pre-fix dark translucent status backgrounds over --color-surface-alt
        const surfaceAlt = tokenRgb('--color-surface-alt', 'dark');
        const oldWarningBg = resolveColor('color-mix(in srgb, #d9850f 34%, transparent)', 'dark', surfaceAlt);
        const oldDangerBg = resolveColor('color-mix(in srgb, #e04f44 38%, transparent)', 'dark', surfaceAlt);
        assert.ok(
            ratio(tokenRgb('--color-warning', 'dark'), oldWarningBg) < 4.5,
            'pre-fix dark warning-bg on surface-alt must fail 4.5:1',
        );
        assert.ok(
            ratio(tokenRgb('--color-danger', 'dark'), oldDangerBg) < 4.5,
            'pre-fix dark danger-bg on surface-alt must fail 4.5:1',
        );

        // Pre-fix dark status buttons: 55% warning rest and solid bright hover stops
        const warningFg = resolveColor('#fbe7c2', 'dark');
        const oldWarningBtnRest = resolveColor('color-mix(in srgb, var(--color-warning) 55%, #2a2114)', 'dark');
        assert.ok(ratio(warningFg, oldWarningBtnRest) < 4.5, 'pre-fix dark warning button rest must fail 4.5:1');
        assert.ok(
            ratio(WHITE, tokenRgb('--color-success', 'dark')) < 4.5,
            'pre-fix solid dark success hover must fail 4.5:1',
        );
        assert.ok(
            ratio(warningFg, tokenRgb('--color-warning', 'dark')) < 4.5,
            'pre-fix solid dark warning hover must fail 4.5:1',
        );
        assert.ok(
            ratio(WHITE, tokenRgb('--color-danger', 'dark')) < 4.5,
            'pre-fix solid dark danger hover must fail 4.5:1',
        );
        assert.ok(
            ratio(WHITE, tokenRgb('--color-info', 'dark')) < 4.5,
            'pre-fix solid dark info hover must fail 4.5:1',
        );
    });
});
