import { readSource as _rsTM, stripCssComments as _sccTM } from './guard-helpers'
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
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const tokensCss = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')
const navCss = readFileSync(new URL('../styles/components/navigation.css', import.meta.url), 'utf8')
const adminCss = readFileSync(new URL('../../../admin/src/styles/admin.css', import.meta.url), 'utf8')

const lightBlock = tokensCss.match(/:root\s*\{([^}]*)\}/)?.[1] ?? ''
const darkBlock = tokensCss.match(/:root\[data-theme=dark\]\s*\{([^}]*)\}/)?.[1] ?? ''

function tokenRaw(name: string, theme: 'light' | 'dark'): string {
    const inBlock = (block: string) => block.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([^;]+);`))?.[1]?.trim()
    return (theme === 'dark' ? inBlock(darkBlock) : undefined) ?? inBlock(lightBlock) ?? ''
}

type Rgb = { r: number; g: number; b: number }

function resolveHex(value: string, theme: 'light' | 'dark', depth = 0): Rgb {
    const v = value.trim()
    const ref = /^var\((--[\w-]+)\)$/.exec(v)
    if (ref && depth < 5) return resolveHex(tokenRaw(ref[1], theme), theme, depth + 1)
    const hex = /^#([0-9a-fA-F]{6})$/.exec(v)
    assert.ok(hex, `expected a hex token value, got: ${v}`)
    return {
        r: parseInt(hex[1].slice(0, 2), 16),
        g: parseInt(hex[1].slice(2, 4), 16),
        b: parseInt(hex[1].slice(4, 6), 16),
    }
}

const tokenRgb = (name: string, theme: 'light' | 'dark'): Rgb => resolveHex(tokenRaw(name, theme), theme)

const luminance = ({ r, g, b }: Rgb): number => {
    const f = (c: number) => {
        c /= 255
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

const ratio = (a: Rgb, b: Rgb): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
}

const over = (top: Rgb, alpha: number, bot: Rgb): Rgb => ({
    r: top.r * alpha + bot.r * (1 - alpha),
    g: top.g * alpha + bot.g * (1 - alpha),
    b: top.b * alpha + bot.b * (1 - alpha),
})

const TEAL = { r: 32, g: 197, b: 181 }
const WHITE = { r: 255, g: 255, b: 255 }
const BLACK = { r: 0, g: 0, b: 0 }

/**
 * Resolves a CSS color value including hex, named white/black, `var(--...)`,
 * and `color-mix(in srgb, <c1> <pct>%, <c2>)` (with `transparent` composited
 * over `backdrop`).
 */
function resolveColor(value: string, theme: 'light' | 'dark', backdrop?: Rgb, depth = 0): Rgb {
    const v = value.trim()
    if (v === 'white') return WHITE
    if (v === 'black') return BLACK
    if (v === 'transparent') {
        assert.ok(backdrop, 'transparent color-mix requires a backdrop surface')
        return backdrop
    }
    const ref = /^var\((--[\w-]+)\)$/.exec(v)
    if (ref && depth < 6) return resolveColor(tokenRaw(ref[1], theme), theme, backdrop, depth + 1)

    const mix = /^color-mix\(\s*in\s+srgb\s*,\s*(.+?)\s+(\d+(?:\.\d+)?)%\s*,\s*(.+?)\s*\)$/.exec(v)
    if (mix && depth < 6) {
        const pct = parseFloat(mix[2]) / 100
        const c1 = resolveColor(mix[1], theme, backdrop, depth + 1)
        const c2 = resolveColor(mix[3], theme, backdrop, depth + 1)
        return over(c1, pct, c2)
    }

    return resolveHex(v, theme, depth)
}

/** The colour a rule paints text, preferring a light-only override when present. */
function paintedColor(css: string, baseSelector: RegExp, lightOverride: RegExp, theme: 'light' | 'dark'): Rgb {
    if (theme === 'light') {
        const overridden = css.match(new RegExp(`${lightOverride.source}[^{]*\\{[^}]*color:\\s*([^;]+);`))?.[1]
        if (overridden) return resolveHex(overridden, 'light')
    }
    const base = css.match(new RegExp(`${baseSelector.source}[^{]*\\{[^}]*color:\\s*([^;]+);`))?.[1]
    assert.ok(base, `no colour found for ${baseSelector.source}`)
    return resolveHex(base, theme)
}

const alphaOf = (css: string, pattern: RegExp): number => {
    const m = css.match(pattern)
    assert.ok(m, `alpha source not found: ${pattern.source}`)
    return parseFloat(m[1])
}

describe('J-2: light accent text clears 4.5:1 (nav pill + admin headers)', () => {
    it('nav active pill text is light-safe over its washed pill background', () => {
        const fg = paintedColor(navCss, /\.nav-link--active/, /:root:not\(\[data-theme=dark\]\)\s+\.nav-link--active/, 'light')
        const activeRule = navCss.match(/\.nav-link--active\s*\{([^}]*)\}/)?.[1] ?? ''
        const alphas = [...activeRule.matchAll(/rgba\(32,\s*197,\s*181,\s*([0-9.]+)\)/g)].map((m) => parseFloat(m[1]))
        assert.ok(alphas.length > 0, 'pill wash stops found in the active rule')
        const bg = over(TEAL, alphas.reduce((a, b) => a + b, 0) / alphas.length, tokenRgb('--color-bg', 'light'))
        assert.ok(ratio(fg, bg) >= 4.5, `nav active ratio ${ratio(fg, bg).toFixed(2)} must be >= 4.5`)
    })

    it('admin table header text clears 4.5:1 over the solid container surface, light-safe + dark', () => {
        // B6 (Dec 2026): .data-table-container is now the opaque solid token
        // var(--color-surface) (admin/src/styles/admin.css:485), not the pre-B6
        // rgba(255,255,255,<alpha>) wash over --color-bg. The thead teal wash
        // (admin.css:500) still sits on that surface, so the effective header
        // background is the wash over the resolved surface token.
        const containerBg = adminCss.match(/\.data-table-container\s*\{[^}]*background:\s*([^;]+);/)?.[1]?.trim() ?? ''
        // Negative-control mechanism: the container background must be a single
        // opaque token reference. A revert to a translucent rgba(...) wash
        // (alpha<1) fails this predicate, so the pin reds structurally instead
        // of silently recomputing contrast over whatever shows through.
        const isOpaqueSolidToken = (v: string): boolean => /^var\(--[\w-]+\)$/.test(v)
        assert.ok(
            isOpaqueSolidToken(containerBg),
            `admin table container background must be an opaque solid token (var(--…)), got: ${containerBg} — a translucent rgba(…, alpha<1) wash fails here`,
        )
        assert.ok(!isOpaqueSolidToken('rgba(255, 255, 255, 0.08)'), 'negative control: the pre-B6 translucent wash fails the opaque-solid-token predicate')
        const surfaceToken = containerBg.match(/^var\((--[\w-]+)\)$/)?.[1]
        assert.ok(surfaceToken, `container background token not found in: ${containerBg}`)
        const theadAlpha = alphaOf(adminCss, /\.data-table thead\s*\{\s*background:\s*rgba\(32,\s*197,\s*181,\s*([0-9.]+)\)/)
        for (const theme of ['light', 'dark'] as const) {
            const fg = paintedColor(adminCss, /\.data-table th/, /:root:not\(\[data-theme=dark\]\)\s+\.data-table th/, theme)
            const bg = over(TEAL, theadAlpha, tokenRgb(surfaceToken, theme))
            assert.ok(ratio(fg, bg) >= 4.5, `admin th (${theme}) ratio ${ratio(fg, bg).toFixed(2)} over ${surfaceToken} + thead wash must be >= 4.5`)
        }
    })

    it('negative control: the judge pair (accent-300 on white, 1.70:1) fails the same predicate', () => {
        assert.ok(ratio(resolveHex('#2fddcc', 'light'), WHITE) < 4.5, 'the pre-fix pair must not pass')
        assert.ok(ratio(resolveHex('#127167', 'light'), WHITE) >= 4.5, 'the light-safe step itself passes on white')
    })
})

describe('J-5/J-15: dark link and info tokens hold >= 4.5:1 across all dark surface tiers', () => {
    const DARK_SURFACES = [
        '--color-bg',
        '--color-surface',
        '--color-surface-alt',
        '--color-surface-container-high',
        '--color-surface-container-highest',
    ] as const

    const infoBgRaw = tokenRaw('--color-info-bg', 'dark')
    const infoBgMatch = infoBgRaw.match(/color-mix\(in srgb,\s*var\((--[\w-]+)\)\s*(\d+(?:\.\d+)?)%,\s*transparent\)/)
    const compositeInfoBg = (surface: (typeof DARK_SURFACES)[number]): Rgb => {
        assert.ok(infoBgMatch, `expected color-mix token for dark --color-info-bg, got: ${infoBgRaw}`)
        return over(tokenRgb(infoBgMatch[1], 'dark'), parseFloat(infoBgMatch[2]) / 100, tokenRgb(surface, 'dark'))
    }

    const adminHoverRowBg = (): Rgb => {
        const hoverAlpha = alphaOf(adminCss, /\.data-table tbody tr:hover\s*\{\s*background:\s*rgba\(32,\s*197,\s*181,\s*([0-9.]+)\)/)
        return over(TEAL, hoverAlpha, tokenRgb('--color-surface', 'dark'))
    }

    it('dark --color-link and --color-link-hover clear 4.5:1 on every dark surface tier and hovered admin rows', () => {
        const link = tokenRgb('--color-link', 'dark')
        const linkHover = tokenRgb('--color-link-hover', 'dark')
        for (const surface of DARK_SURFACES) {
            const bg = tokenRgb(surface, 'dark')
            assert.ok(ratio(link, bg) >= 4.5, `dark --color-link on ${surface}: ${ratio(link, bg).toFixed(2)} must be >= 4.5`)
            assert.ok(ratio(linkHover, bg) >= 4.5, `dark --color-link-hover on ${surface}: ${ratio(linkHover, bg).toFixed(2)} must be >= 4.5`)
        }
        const hoveredRow = adminHoverRowBg()
        assert.ok(ratio(link, hoveredRow) >= 4.5, `dark --color-link on hovered admin row: ${ratio(link, hoveredRow).toFixed(2)} must be >= 4.5`)
        assert.ok(ratio(linkHover, hoveredRow) >= 4.5, `dark --color-link-hover on hovered admin row: ${ratio(linkHover, hoveredRow).toFixed(2)} must be >= 4.5`)
    })

    it('dark --color-info clears 4.5:1 over composited --color-info-bg on every dark surface tier', () => {
        const info = tokenRgb('--color-info', 'dark')
        for (const surface of DARK_SURFACES) {
            const bg = compositeInfoBg(surface)
            assert.ok(ratio(info, bg) >= 4.5, `dark --color-info on --color-info-bg over ${surface}: ${ratio(info, bg).toFixed(2)} must be >= 4.5`)
        }
    })

    it('light --color-link regression pin: still clears 4.5:1 on light bg', () => {
        assert.ok(ratio(tokenRgb('--color-link', 'light'), tokenRgb('--color-bg', 'light')) >= 4.5)
    })

    it('negative control: previous --color-blue-300 (#3a9fd8) fails on elevated dark surfaces, hovered admin rows, and composited --color-info-bg', () => {
        const prevBlue300 = tokenRgb('--color-blue-300', 'dark')
        assert.ok(ratio(prevBlue300, tokenRgb('--color-surface-alt', 'dark')) < 4.5, 'blue-300 fails on --color-surface-alt')
        assert.ok(ratio(prevBlue300, tokenRgb('--color-surface-container-highest', 'dark')) < 4.5, 'blue-300 fails on --color-surface-container-highest')
        assert.ok(ratio(prevBlue300, adminHoverRowBg()) < 4.5, 'blue-300 fails on hovered admin table row')
        assert.ok(ratio(prevBlue300, compositeInfoBg('--color-surface')) < 4.5, 'blue-300 fails on composited --color-info-bg over --color-surface')
        assert.ok(ratio(prevBlue300, compositeInfoBg('--color-surface-alt')) < 4.5, 'blue-300 fails on composited --color-info-bg over --color-surface-alt')
        assert.ok(ratio(prevBlue300, compositeInfoBg('--color-surface-container-highest')) < 4.5, 'blue-300 fails on composited --color-info-bg over --color-surface-container-highest')
    })

    it('negative control: the judge’s assumed anchor pair (#0B72B0 on dark bg, 3.29:1) fails the same predicate', () => {
        assert.ok(ratio(resolveHex('#0B72B0', 'dark'), tokenRgb('--color-bg', 'dark')) < 4.5)
    })
})

describe('dark CTA buttons hold >= 4.5:1 at rest and hover (pill-disabled carry-out)', () => {
    // Button tokens live in their own :root blocks (light :847-ish, dark :902-ish in
    // source order: light-main, dark-main, light-buttons, dark-buttons). Resolve in
    // cascade order: dark prefers the dark button/main blocks, light the button block.
    const rootBlocks = [...tokensCss.matchAll(/:root(?:\[data-theme=(?:"dark"|dark)\])?\s*\{([^}]*)\}/g)].map((m) => m[1])
    const inBlock = (block: string | undefined, name: string) =>
        block?.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([^;]+);`))?.[1]?.trim()

    function btnTokenRaw(name: string, theme: 'light' | 'dark'): string {
        const [lightMain, darkMain, lightBtn, darkBtn] = [rootBlocks[0], rootBlocks[1], rootBlocks[2], rootBlocks[3]]
        const value = theme === 'dark'
            ? inBlock(darkBtn, name) ?? inBlock(darkMain, name) ?? inBlock(lightBtn, name) ?? inBlock(lightMain, name)
            : inBlock(lightBtn, name) ?? inBlock(lightMain, name)
        assert.ok(value, `button token ${name} (${theme}) not found`)
        return value
    }
    const btnRgb = (name: string, theme: 'light' | 'dark'): Rgb => resolveHex(btnTokenRaw(name, theme), theme)

    /** Alpha of a `color-mix(in srgb, var(--x) NN%, transparent)` token value. */
    const mixAlpha = (name: string, theme: 'light' | 'dark'): number => {
        const m = btnTokenRaw(name, theme).match(/(\d+(?:\.\d+)?)%/)
        assert.ok(m, `${name} should be a color-mix percentage, got: ${btnTokenRaw(name, theme)}`)
        return parseFloat(m[1]) / 100
    }

    it('dark primary button text clears 4.5:1 on its rest and hover fills', () => {
        const fg = btnRgb('--btn-primary-fg', 'dark')
        assert.ok(
            ratio(fg, btnRgb('--btn-primary-bg', 'dark')) >= 4.5,
            `dark primary rest ratio ${ratio(fg, btnRgb('--btn-primary-bg', 'dark')).toFixed(2)} must be >= 4.5`,
        )
        assert.ok(
            ratio(fg, btnRgb('--btn-primary-bg-hover', 'dark')) >= 4.5,
            `dark primary hover ratio ${ratio(fg, btnRgb('--btn-primary-bg-hover', 'dark')).toFixed(2)} must be >= 4.5`,
        )
    })

    it('dark ghost button text clears 4.5:1 at rest and hover over bg and surface', () => {
        const fg = btnRgb('--btn-ghost-fg', 'dark')
        const accent300 = tokenRgb('--color-accent-300', 'dark')
        for (const stop of ['--btn-ghost-bg', '--btn-ghost-bg-hover'] as const) {
            const a = mixAlpha(stop, 'dark')
            for (const behind of ['--color-bg', '--color-surface'] as const) {
                const bg = over(accent300, a, tokenRgb(behind, 'dark'))
                assert.ok(ratio(fg, bg) >= 4.5, `${stop} over ${behind}: ${ratio(fg, bg).toFixed(2)} must be >= 4.5`)
            }
        }
    })

    it('dark info button text clears 4.5:1 on its rest and hover fills', () => {
        const fg = btnRgb('--btn-info-fg', 'dark')
        const rest = resolveColor(btnTokenRaw('--btn-info-bg', 'dark'), 'dark')
        const hover = resolveColor(btnTokenRaw('--btn-info-bg-hover', 'dark'), 'dark')
        assert.ok(
            ratio(fg, rest) >= 4.5,
            `dark info rest ratio ${ratio(fg, rest).toFixed(2)} must be >= 4.5`,
        )
        assert.ok(
            ratio(fg, hover) >= 4.5,
            `dark info hover ratio ${ratio(fg, hover).toFixed(2)} must be >= 4.5`,
        )
    })

    it('light primary button pairs stay >= 4.5:1 (regression pin)', () => {
        const fg = btnRgb('--btn-primary-fg', 'light')
        assert.ok(ratio(fg, btnRgb('--btn-primary-bg', 'light')) >= 4.5, 'light primary rest')
        assert.ok(ratio(fg, btnRgb('--btn-primary-bg-hover', 'light')) >= 4.5, 'light primary hover')
    })

    it('negative control: white on accent-400 (2.16:1, the carry-out ceiling) fails the same predicate', () => {
        assert.ok(ratio(WHITE, tokenRgb('--color-accent-400', 'dark')) < 4.5, 'the pre-fix dark primary pair must not pass')
    })
})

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
    const primitivesCss = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8')

    // Button tokens live in their own :root blocks after the main/dark blocks;
    // resolve in cascade order (same order note as the dark-CTA describe above).
    const allRootBlocks = [...tokensCss.matchAll(/:root(?:\[data-theme=(?:"dark"|dark)\])?\s*\{([^}]*)\}/g)].map((m) => m[1])
    const blockVal = (block: string | undefined, name: string) =>
        block?.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([^;]+);`))?.[1]?.trim()
    function btnRaw(name: string, theme: 'light' | 'dark'): string {
        const [lightMain, darkMain, lightBtn, darkBtn] = [allRootBlocks[0], allRootBlocks[1], allRootBlocks[2], allRootBlocks[3]]
        const value = theme === 'dark'
            ? blockVal(darkBtn, name) ?? blockVal(darkMain, name) ?? blockVal(lightBtn, name) ?? blockVal(lightMain, name)
            : blockVal(lightBtn, name) ?? blockVal(lightMain, name)
        assert.ok(value, `button token ${name} (${theme}) not found`)
        return value
    }
    const btnRgbM13 = (name: string, theme: 'light' | 'dark'): Rgb => resolveHex(btnRaw(name, theme), theme)
    const mixPct = (name: string, theme: 'light' | 'dark'): number => {
        const m = btnRaw(name, theme).match(/(\d+(?:\.\d+)?)%/)
        assert.ok(m, `${name} should be a color-mix percentage, got: ${btnRaw(name, theme)}`)
        return parseFloat(m[1]) / 100
    }

    it('card-tagline body text takes the muted role, >= 4.5:1 on surface and bg in both themes', () => {
        const rule = primitivesCss.match(/^\.card-tagline\s*\{([^}]*)\}/m)?.[1] ?? ''
        const painted = rule.match(/color:\s*([^;]+);/)?.[1]?.trim() ?? ''
        assert.strictEqual(painted, 'var(--color-text-muted)', 'base .card-tagline rule must paint body copy muted, not inherited link-blue')
        for (const theme of ['light', 'dark'] as const) {
            const fg = tokenRgb('--color-text-muted', theme)
            for (const behind of ['--color-surface', '--color-bg'] as const) {
                const r = ratio(fg, tokenRgb(behind, theme))
                assert.ok(r >= 4.5, `muted tagline (${theme}) on ${behind}: ${r.toFixed(2)} must be >= 4.5`)
            }
        }
    })

    it('ghost button text clears 4.5:1 in light at rest and hover (regression pin)', () => {
        const fg = btnRgbM13('--btn-ghost-fg', 'light')
        const accent500 = tokenRgb('--color-accent-500', 'light')
        for (const stop of ['--btn-ghost-bg', '--btn-ghost-bg-hover'] as const) {
            const a = mixPct(stop, 'light')
            for (const behind of ['--color-surface', '--color-bg'] as const) {
                const bg = over(accent500, a, tokenRgb(behind, 'light'))
                assert.ok(ratio(fg, bg) >= 4.5, `${stop} over ${behind} (light): ${ratio(fg, bg).toFixed(2)} must be >= 4.5`)
            }
        }
    })

    it('plain outline button text (--color-on-secondary) clears 4.5:1 in both themes', () => {
        const outlineRule = tokensCss.match(/^\.btn-outline\s*\{([^}]*)\}/m)?.[1] ?? ''
        const fgToken = outlineRule.match(/--btn-fg:\s*var\((--[\w-]+)\)/)?.[1] ?? ''
        assert.strictEqual(fgToken, '--color-on-secondary', 'outline buttons paint via the solid on-secondary token')
        for (const theme of ['light', 'dark'] as const) {
            const fg = tokenRgb('--color-on-secondary', theme)
            for (const behind of ['--color-surface', '--color-bg'] as const) {
                const r = ratio(fg, tokenRgb(behind, theme))
                assert.ok(r >= 4.5, `outline fg (${theme}) on ${behind}: ${r.toFixed(2)} must be >= 4.5`)
            }
        }
    })

    it('featured accent-card outline buttons take the solid accent-700 step in light (>= 4.5 on both gradient stops), dark unchanged', () => {
        const override = tokensCss.match(/:root:not\(\[data-theme=dark\]\)\s+\.card\[data-tone=accent\]\s+\.btn-outline\s*\{([^}]*)\}/)?.[1] ?? ''
        const painted = override.match(/color:\s*var\((--[\w-]+)\)/)?.[1] ?? ''
        assert.strictEqual(painted, '--color-accent-700', 'light accent-card outline buttons must override the accent-600 link rule with accent-700')
        const fg = tokenRgb('--color-accent-700', 'light')
        for (const stop of ['--color-accent-50', '--color-accent-100'] as const) {
            const r = ratio(fg, tokenRgb(stop, 'light'))
            assert.ok(r >= 4.5, `accent-700 on ${stop} (light gradient stop): ${r.toFixed(2)} must be >= 4.5`)
        }
        // Dark unchanged: scaffold pins the dark outline pair (white on surface) still holding.
        assert.ok(ratio(tokenRgb('--color-on-secondary', 'dark'), tokenRgb('--color-surface', 'dark')) >= 4.5, 'dark outline fg on dark surface unchanged')
    })

    it('negative control: the pre-fix pale pair (accent-300 on accent-100, 1.32:1) fails the same predicate', () => {
        assert.ok(ratio(tokenRgb('--color-accent-300', 'light'), tokenRgb('--color-accent-100', 'light')) < 4.5)
        assert.ok(ratio(tokenRgb('--color-accent-600', 'light'), tokenRgb('--color-accent-100', 'light')) < 5.0, 'the thin 4.53:1 accent-600 margin must not pass as the fixed state')
    })
})

describe('dark accent text does not regress', () => {
    it('dark nav active keeps the bright accent step over its pill wash', () => {
        const fg = paintedColor(navCss, /\.nav-link--active/, /:root:not\(\[data-theme=dark\]\)\s+\.nav-link--active/, 'dark')
        const activeRule = navCss.match(/\.nav-link--active\s*\{([^}]*)\}/)?.[1] ?? ''
        const alphas = [...activeRule.matchAll(/rgba\(32,\s*197,\s*181,\s*([0-9.]+)\)/g)].map((m) => parseFloat(m[1]))
        const bg = over(TEAL, alphas.reduce((a, b) => a + b, 0) / alphas.length, tokenRgb('--color-bg', 'dark'))
        assert.ok(ratio(fg, bg) >= 4.5, `dark nav active ratio ${ratio(fg, bg).toFixed(2)} must stay >= 4.5`)
    })
})

describe('steady-state muted text and placeholders keep full opacity (>= 4.5:1 both themes)', () => {
    const footerCss = readFileSync(new URL('../styles/components/footer.css', import.meta.url), 'utf8')
    const blogCss = readFileSync(new URL('../styles/components/blog.css', import.meta.url), 'utf8')
    const waitlistCss = readFileSync(new URL('../styles/components/waitlist.css', import.meta.url), 'utf8')
    const primitivesCss = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8')
    const adminTokensCss = readFileSync(new URL('../../../admin/src/styles/tokens.css', import.meta.url), 'utf8')

    const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

    /** All numeric opacity declarations found inside rules whose selector matches `selector`. */
    function opacitiesFor(css: string, selector: RegExp): number[] {
        const clean = stripComments(css)
        const ruleRe = new RegExp(`${selector.source}\\s*\\{([^}]*)\\}`, 'gm')
        const values: number[] = []
        for (const match of clean.matchAll(ruleRe)) {
            for (const op of match[1].matchAll(/(?<![\w-])opacity:\s*([0-9]*\.?[0-9]+)/g)) {
                values.push(parseFloat(op[1]))
            }
        }
        return values
    }

    const hasExplicitFullPlaceholderOpacity = (css: string): boolean => {
        const values = opacitiesFor(css, /input::placeholder,\s*\n?\s*textarea::placeholder/)
        return values.length > 0 && values.every((v) => v >= 1)
    }

    const hasDimmedOpacity = (css: string, selector: RegExp): boolean =>
        opacitiesFor(css, selector).some((v) => v < 1)

    it('global input::placeholder and textarea::placeholder explicitly declare opacity: 1 in frontend and admin tokens', () => {
        assert.strictEqual(
            hasExplicitFullPlaceholderOpacity(tokensCss),
            true,
            'frontend/src/styles/tokens.css must set opacity: 1 on input::placeholder, textarea::placeholder (overrides Firefox 0.54 default)',
        )
        assert.strictEqual(
            hasExplicitFullPlaceholderOpacity(adminTokensCss),
            true,
            'admin/src/styles/tokens.css must stay synced with opacity: 1 on global placeholders',
        )
    })

    it('blocks opacity < 1 on steady-state muted text and placeholder rules across frontend and admin', () => {
        const guarded: Array<[string, string, RegExp]> = [
            ['footer.css .footer-tagline-small', footerCss, /\.footer-tagline-small/],
            ['tokens.css .form-note', tokensCss, /^\.form-note/],
            ['waitlist.css .form-note', waitlistCss, /^\.form-note/],
            ['blog.css .blog-card-readtime', blogCss, /\.blog-card-readtime/],
            ['waitlist.css .waitlist-form .form-input::placeholder', waitlistCss, /\.waitlist-form\s+\.form-input::placeholder/],
            ['primitives.css .scan-bar input::placeholder', primitivesCss, /\.scan-bar\s+input::placeholder/],
            ['admin.css .form-input::placeholder', adminCss, /\.form-input::placeholder/],
            ['admin.css .admin-header p', adminCss, /\.admin-header\s+p/],
        ]
        for (const [label, css, selector] of guarded) {
            assert.strictEqual(
                hasDimmedOpacity(css, selector),
                false,
                `${label} must not apply opacity < 1 (dimming muted text drops light-mode contrast below 4.5:1)`,
            )
        }
    })

    it('alpha-composited contrast of muted text tokens clears 4.5:1 on light and dark surfaces at opacity 1', () => {
        const placeholderAlpha = opacitiesFor(tokensCss, /input::placeholder,\s*\n?\s*textarea::placeholder/)[0] ?? 0
        assert.strictEqual(placeholderAlpha, 1, 'placeholder alpha must be 1')
        for (const theme of ['light', 'dark'] as const) {
            for (const fgToken of ['--color-text-muted', '--color-on-surface-variant'] as const) {
                const fg = tokenRgb(fgToken, theme)
                for (const bgToken of ['--color-bg', '--color-surface', '--color-surface-container-low'] as const) {
                    const bg = tokenRgb(bgToken, theme)
                    const composited = over(fg, placeholderAlpha, bg)
                    const r = ratio(composited, bg)
                    assert.ok(
                        r >= 4.5,
                        `${fgToken} at opacity ${placeholderAlpha} over ${bgToken} (${theme}): ${r.toFixed(2)}:1 must be >= 4.5:1`,
                    )
                }
            }
        }
    })

    it('negative control: reintroducing opacity: 0.75 on ::placeholder or opacity: 0.8 on .footer-tagline-small fails the guard', () => {
        const regressedPlaceholder = 'input::placeholder,\ntextarea::placeholder {\n  color: var(--color-text-muted);\n  opacity: 0.75;\n}'
        assert.strictEqual(
            hasExplicitFullPlaceholderOpacity(regressedPlaceholder),
            false,
            'opacity: 0.75 on global ::placeholder must fail the explicit full-opacity guard',
        )
        const mutedLight = tokenRgb('--color-text-muted', 'light')
        const surfaceLight = tokenRgb('--color-surface', 'light')
        assert.ok(
            ratio(over(mutedLight, 0.75, surfaceLight), surfaceLight) < 4.5,
            'opacity: 0.75 on light --color-text-muted over --color-surface drops below 4.5:1',
        )

        const regressedFooterTagline = '.footer-tagline-small {\n  opacity: 0.8;\n  font-style: italic;\n}'
        assert.strictEqual(
            hasDimmedOpacity(regressedFooterTagline, /\.footer-tagline-small/),
            true,
            'opacity: 0.8 on .footer-tagline-small must trip the dimmed-opacity guard',
        )
        const bgLight = tokenRgb('--color-bg', 'light')
        assert.ok(
            ratio(over(mutedLight, 0.8, bgLight), bgLight) < 4.5,
            'opacity: 0.8 on light --color-text-muted over --color-bg drops below 4.5:1',
        )
    })
})

describe('dark translucent token mixes and status button hover stops hold >= 4.5:1', () => {
    const allRootBlocks = [...tokensCss.matchAll(/:root(?:\[data-theme=(?:"dark"|dark)\])?\s*\{([^}]*)\}/g)].map((m) => m[1])
    const blockVal = (block: string | undefined, name: string) =>
        block?.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([^;]+);`))?.[1]?.trim()

    function btnTokenRaw(name: string, theme: 'light' | 'dark'): string {
        const [lightMain, darkMain, lightBtn, darkBtn] = [allRootBlocks[0], allRootBlocks[1], allRootBlocks[2], allRootBlocks[3]]
        const value = theme === 'dark'
            ? blockVal(darkBtn, name) ?? blockVal(darkMain, name) ?? blockVal(lightBtn, name) ?? blockVal(lightMain, name)
            : blockVal(lightBtn, name) ?? blockVal(lightMain, name)
        assert.ok(value, `button token ${name} (${theme}) not found`)
        return value
    }

    const accentCardRestRaw = tokensCss.match(/^\.card\[data-tone=accent\]\s*\{[^}]*background:\s*([^;]+);/m)?.[1]?.trim() ?? ''
    const accentCardHoverRaw = tokensCss.match(/^\.card\[data-tone=accent\]:hover\s*\{[^}]*background:\s*([^;]+);/m)?.[1]?.trim() ?? ''

    it('dark ghost button clears 4.5:1 at rest and hover over bg, surface, and .card[data-tone=accent] (rest and hover)', () => {
        assert.ok(accentCardRestRaw, '.card[data-tone=accent] background rule must exist')
        assert.ok(accentCardHoverRaw, '.card[data-tone=accent]:hover background rule must exist')

        const fg = resolveColor(btnTokenRaw('--btn-ghost-fg', 'dark'), 'dark')
        const backdrops: Array<[string, Rgb]> = [
            ['--color-bg', tokenRgb('--color-bg', 'dark')],
            ['--color-surface', tokenRgb('--color-surface', 'dark')],
            ['.card[data-tone=accent]', resolveColor(accentCardRestRaw, 'dark')],
            ['.card[data-tone=accent]:hover', resolveColor(accentCardHoverRaw, 'dark')],
        ]

        for (const stop of ['--btn-ghost-bg', '--btn-ghost-bg-hover'] as const) {
            const rawStop = btnTokenRaw(stop, 'dark')
            for (const [label, backdrop] of backdrops) {
                const bg = resolveColor(rawStop, 'dark', backdrop)
                const r = ratio(fg, bg)
                assert.ok(r >= 4.5, `${stop} over ${label}: ${r.toFixed(2)} must be >= 4.5`)
            }
        }
    })

    it('dark status buttons (success, warning, danger, info) clear 4.5:1 at rest and hover', () => {
        const statuses = ['success', 'warning', 'danger', 'info'] as const
        for (const status of statuses) {
            const fg = resolveColor(btnTokenRaw(`--btn-${status}-fg`, 'dark'), 'dark')
            for (const stop of [`--btn-${status}-bg`, `--btn-${status}-bg-hover`] as const) {
                const bg = resolveColor(btnTokenRaw(stop, 'dark'), 'dark')
                const r = ratio(fg, bg)
                assert.ok(r >= 4.5, `${stop} vs --btn-${status}-fg (dark): ${r.toFixed(2)} must be >= 4.5`)
            }
        }
    })

    it('dark translucent status backgrounds clear 4.5:1 over bg, bg-alt, surface, and surface-alt', () => {
        const pairs = [
            ['--color-success', '--color-success-bg'],
            ['--color-warning', '--color-warning-bg'],
            ['--color-danger', '--color-danger-bg'],
        ] as const
        const surfaces = ['--color-bg', '--color-bg-alt', '--color-surface', '--color-surface-alt'] as const

        for (const [fgToken, bgToken] of pairs) {
            const fg = tokenRgb(fgToken, 'dark')
            const bgRaw = tokenRaw(bgToken, 'dark')
            for (const surface of surfaces) {
                const bg = resolveColor(bgRaw, 'dark', tokenRgb(surface, 'dark'))
                const r = ratio(fg, bg)
                assert.ok(r >= 4.5, `${fgToken} on ${bgToken} over ${surface} (dark): ${r.toFixed(2)} must be >= 4.5`)
            }
        }
    })

    it('negative controls: pre-fix dark ghost, status button, and translucent status mixes fail 4.5:1', () => {
        // Pre-fix dark ghost: accent-150 on 25%/28% accent-300 over .card[data-tone=accent]
        const oldGhostFg = tokenRgb('--color-accent-150', 'dark')
        const accentCardRest = resolveColor(accentCardRestRaw, 'dark')
        const accentCardHover = resolveColor(accentCardHoverRaw, 'dark')
        const oldGhostRest = resolveColor('color-mix(in srgb, var(--color-accent-300) 25%, transparent)', 'dark', accentCardRest)
        const oldGhostHover = resolveColor('color-mix(in srgb, var(--color-accent-300) 28%, transparent)', 'dark', accentCardHover)
        assert.ok(ratio(oldGhostFg, oldGhostRest) < 4.5, 'pre-fix dark ghost rest on accent card must fail 4.5:1')
        assert.ok(ratio(oldGhostFg, oldGhostHover) < 4.5, 'pre-fix dark ghost hover on hovered accent card must fail 4.5:1')

        // Pre-fix dark translucent status backgrounds over --color-surface-alt
        const surfaceAlt = tokenRgb('--color-surface-alt', 'dark')
        const oldWarningBg = resolveColor('color-mix(in srgb, #d9850f 34%, transparent)', 'dark', surfaceAlt)
        const oldDangerBg = resolveColor('color-mix(in srgb, #e04f44 38%, transparent)', 'dark', surfaceAlt)
        assert.ok(ratio(tokenRgb('--color-warning', 'dark'), oldWarningBg) < 4.5, 'pre-fix dark warning-bg on surface-alt must fail 4.5:1')
        assert.ok(ratio(tokenRgb('--color-danger', 'dark'), oldDangerBg) < 4.5, 'pre-fix dark danger-bg on surface-alt must fail 4.5:1')

        // Pre-fix dark status buttons: 55% warning rest and solid bright hover stops
        const warningFg = resolveColor('#fbe7c2', 'dark')
        const oldWarningBtnRest = resolveColor('color-mix(in srgb, var(--color-warning) 55%, #2a2114)', 'dark')
        assert.ok(ratio(warningFg, oldWarningBtnRest) < 4.5, 'pre-fix dark warning button rest must fail 4.5:1')
        assert.ok(ratio(WHITE, tokenRgb('--color-success', 'dark')) < 4.5, 'pre-fix solid dark success hover must fail 4.5:1')
        assert.ok(ratio(warningFg, tokenRgb('--color-warning', 'dark')) < 4.5, 'pre-fix solid dark warning hover must fail 4.5:1')
        assert.ok(ratio(WHITE, tokenRgb('--color-danger', 'dark')) < 4.5, 'pre-fix solid dark danger hover must fail 4.5:1')
        assert.ok(ratio(WHITE, tokenRgb('--color-info', 'dark')) < 4.5, 'pre-fix solid dark info hover must fail 4.5:1')
    })
})

// Joined from launch-board-tab-marker.test.ts
;(() => {
const readSource = _rsTM; const stripCssComments = _sccTM;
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

const readComponentCss = (file: string) => stripCssComments(readSource(import.meta.url, `../styles/components/${file}`))

const primitives = readComponentCss('primitives.css')
const designSystem = readComponentCss('design-system.css')
const index = readComponentCss('index.css')

/** Body of the first top-level `.tab { ... }` rule, or null. `.tab:hover`/`.tab[...]` do not match. */
function baseTabRule(css: string): string | null {
    const match = stripCssComments(css).match(/(?:^|\n)\.tab\s*\{([^}]*)\}/)
    return match ? match[1] : null
}

/** Body of the active-tab rule (both the aria-selected and aria-current selector forms). */
function activeTabRule(css: string): string | null {
    const match = stripCssComments(css).match(
        /\.tab\[aria-selected="true"\]\s*,\s*\.tab\[aria-current="page"\]\s*\{([^}]*)\}/,
    )
    return match ? match[1] : null
}

/** Body of the dark-theme active-tab override rule, or null. */
function darkActiveTabRule(css: string): string | null {
    const match = stripCssComments(css).match(
        /:root\[data-theme="dark"\]\s+\.tab\[aria-selected="true"\]\s*,\s*:root\[data-theme="dark"\]\s+\.tab\[aria-current="page"\]\s*\{([^}]*)\}/,
    )
    return match ? match[1] : null
}

/**
 * Any border reset that would zero the reserved marker width — shorthand or
 * any single side (F3: the old regex could not see `border-bottom: 0`).
 */
const BORDER_RESET = /(?:^|[;{\s])border(?:-width|-(?:bottom|top|left|right)(?:-width)?)?\s*:\s*(?:0(?:px|rem|em)?|none)\b/

const tokens = stripCssComments(readSource(import.meta.url, '../styles/tokens.css'))

function tokenHex(block: string, name: string): string {
    const hex = block.match(new RegExp(`${name}\\s*:\\s*(#[0-9a-fA-F]{6})`))?.[1]
    assert.ok(hex, `tokens.css must define ${name} as a 6-digit hex`)
    return hex
}

function luminance(hex: string): number {
    const channels = [1, 3, 5].map((i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]
}

function contrastRatio(a: string, b: string): number {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
}

function hasValidTabMarkerCascade(primitivesCss: string, designSystemCss: string): boolean {
    const dsRule = baseTabRule(designSystemCss)
    if (dsRule && BORDER_RESET.test(dsRule)) return false
    const active = activeTabRule(primitivesCss)
    return Boolean(active && /border-bottom-color:\s*var\(--color-accent-600\)/.test(active))
}

describe('launch-board tab marker', () => {
    it('loads primitives.css before design-system.css, as the marker depends on that order', () => {
        const first = index.indexOf("'./primitives.css'")
        const later = index.indexOf("'./design-system.css'")
        assert.ok(first !== -1 && later !== -1, 'both stylesheets are imported by components/index.css')
        assert.ok(first < later, 'primitives.css must load before design-system.css')
    })

    it('reserves a real 2px border on every tab, so the marker cannot shift layout', () => {
        const rule = baseTabRule(primitives)
        assert.ok(rule, 'primitives.css must own a base `.tab` rule')
        assert.match(
            rule,
            /border-bottom:\s*2px solid transparent/,
            'primitives.css `.tab` must reserve border-bottom: 2px solid transparent in both states',
        )
    })

    it('colours the marker without ever letting a later rule zero the border width', () => {
        assert.strictEqual(hasValidTabMarkerCascade(primitives, designSystem), true)
    })

    it('negative control: a border: 0 reset in design-system.css fails the tab marker cascade guard', () => {
        assert.strictEqual(hasValidTabMarkerCascade(primitives, '\n.tab { border: 0; }'), false)
        assert.strictEqual(hasValidTabMarkerCascade(primitives, '\n.tab { border-bottom: 0; }'), false)
    })

    it('overrides the marker to accent-400 in the dark theme', () => {
        const dark = darkActiveTabRule(primitives)
        assert.ok(dark, 'primitives.css must own a :root[data-theme="dark"] active-tab override')
        assert.match(
            dark,
            /border-bottom-color:\s*var\(--color-accent-400\)/,
            'in dark, accent-600 falls under 3:1, so the marker must switch to accent-400',
        )
    })

    it('keeps the marker at WCAG 3:1 against its page background in both themes', () => {
        const darkBlock = tokens.match(/:root\[data-theme="?dark"?\]\s*\{([^}]*)\}/)?.[1]
        assert.ok(darkBlock, 'tokens.css must define a dark ([data-theme=dark]) block')
        const lightBg = tokenHex(tokens, '--color-bg')
        const darkBg = tokenHex(darkBlock, '--color-bg')
        const accent600 = tokenHex(tokens, '--color-accent-600')
        const accent400 = tokenHex(tokens, '--color-accent-400')

        const active = activeTabRule(primitives)
        assert.ok(active, 'primitives.css must own the active-tab rule')
        const baseToken = active.match(/border-bottom-color:\s*var\((--color-accent-\d+)\)/)?.[1]
        assert.ok(baseToken, 'the base active rule must paint with an accent token')
        const baseHex = tokenHex(tokens, baseToken)
        const baseRatio = contrastRatio(baseHex, lightBg)
        assert.ok(
            baseRatio >= 3,
            `${baseToken} on the light background is ${baseRatio.toFixed(2)}:1, under the 3:1 non-text minimum`,
        )
        assert.ok(
            contrastRatio(accent600, lightBg) >= 3,
            `accent-600 on the light background must reach 3:1; got ${contrastRatio(accent600, lightBg).toFixed(2)}:1`,
        )
        assert.ok(
            contrastRatio(accent400, darkBg) >= 3,
            `accent-400 on the dark background must reach 3:1; got ${contrastRatio(accent400, darkBg).toFixed(2)}:1`,
        )
        assert.ok(
            Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 0.01,
            'sanity: black on white must compute to 21:1',
        )
    })

    it('negative control: the border-reset regex sees a single-side reset, not the reserved border', () => {
        assert.match('border-bottom: 0;', BORDER_RESET, 'a border-bottom: 0 reset must match')
        assert.match('.tab { border-bottom: 0; }', BORDER_RESET, 'a reset inside a rule must match')
        assert.match('border-bottom-width: 0;', BORDER_RESET, 'a border-bottom-width: 0 reset must match')
        assert.match('border: 0px;', BORDER_RESET, 'a border: 0px reset must match')
        assert.doesNotMatch(
            'border-bottom: 2px solid transparent;',
            BORDER_RESET,
            'the reserved 2px transparent border must not match',
        )
        assert.doesNotMatch(
            'border-bottom-width: 2px;',
            BORDER_RESET,
            'a real 2px side width must not match',
        )
    })
})
})()

// Joined from countdown-layout.test.ts
;(() => {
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

const tokensCss = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')
const upcoming = readFileSync(new URL('../pages/launches/upcoming.astro', import.meta.url), 'utf8')

const lightBlock = tokensCss.match(/:root\s*\{([^}]*)\}/)?.[1] ?? ''
const darkBlock = tokensCss.match(/:root\[data-theme=dark\]\s*\{([^}]*)\}/)?.[1] ?? ''

function tokenRaw(name: string, theme: 'light' | 'dark'): string {
    const inBlock = (block: string) => block.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([^;]+);`))?.[1]?.trim()
    return (theme === 'dark' ? inBlock(darkBlock) : undefined) ?? inBlock(lightBlock) ?? ''
}

type Rgb = { r: number; g: number; b: number }

function resolveHex(value: string, theme: 'light' | 'dark', depth = 0): Rgb {
    const v = value.trim()
    const ref = /^var\((--[\w-]+)\)$/.exec(v)
    if (ref && depth < 5) return resolveHex(tokenRaw(ref[1], theme), theme, depth + 1)
    const hex = /^#([0-9a-fA-F]{6})$/.exec(v)
    assert.ok(hex, `expected a hex token value, got: ${v}`)
    return {
        r: parseInt(hex[1].slice(0, 2), 16),
        g: parseInt(hex[1].slice(2, 4), 16),
        b: parseInt(hex[1].slice(4, 6), 16),
    }
}

const tokenRgb = (name: string, theme: 'light' | 'dark'): Rgb => resolveHex(tokenRaw(name, theme), theme)

const luminance = ({ r, g, b }: Rgb): number => {
    const f = (c: number) => {
        c /= 255
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}

const ratio = (a: Rgb, b: Rgb): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
}

/** Every `.countdown-timer { ... }` body in cascade order (the file defines it twice). */
const timerBodies = [...tokensCss.matchAll(/\.countdown-timer\s*\{([^}]*)\}/g)].map((m) => m[1])
/** The enforce-solid-colour rule that paints numerals and separators (both themes). */
const painted = (dark: boolean): Rgb => {
    const re = dark
        ? /:root\[data-theme=dark\]\s+\.countdown-timer \.timer-number,\s*:root\[data-theme=dark\]\s+\.countdown-timer \.timer-separator\s*\{[^}]*color:\s*([^;]+);/
        : /\.countdown-timer \.timer-number,\s*\.countdown-timer \.timer-separator\s*\{[^}]*color:\s*([^;]+);/
    const raw = tokensCss.match(re)?.[1]
    assert.ok(raw, `timer numeral colour rule not found (dark=${dark})`)
    return resolveHex(raw.replace(/!important.*$/, ''), dark ? 'dark' : 'light')
}
/** A scoped card rule body, e.g. `.upcoming-countdown .timer-unit { ... }`. */
const scopedBody = (selector: string): string => {
    const body = tokensCss.match(new RegExp(`\\.upcoming-countdown ${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`))?.[1]
    assert.ok(body, `scoped rule .upcoming-countdown ${selector} not found`)
    return body
}

describe('B4: a countdown timer never wraps unit-by-unit', () => {
    it('no .countdown-timer rule wraps (both definitions pin nowrap)', () => {
        assert.ok(timerBodies.length >= 2, 'expected both .countdown-timer definitions to still exist')
        for (const body of timerBodies) {
            assert.doesNotMatch(body, /flex-wrap:\s*wrap/, 'a wrapping timer interleaves across launches')
        }
        assert.ok(
            timerBodies.some((b) => /flex-wrap:\s*nowrap/.test(b)),
            'at least one .countdown-timer rule must pin nowrap',
        )
    })

    it('negative control: the pre-fix wrapping rule fails the no-wrap predicate', () => {
        const fixture = '.countdown-timer { display: flex; flex-wrap: wrap; }'
        assert.match(fixture, /flex-wrap:\s*wrap/)
    })

    it('the upcoming board wraps each Countdown in the scoped card class', () => {
        const wrapperAt = upcoming.indexOf('upcoming-countdown')
        const countdownAt = upcoming.indexOf('<Countdown')
        assert.ok(wrapperAt !== -1, 'upcoming.astro must scope the countdown wrapper')
        assert.ok(countdownAt !== -1 && wrapperAt < countdownAt, 'the scoped wrapper must wrap the Countdown')
    })

    it('card-scoped timer is nowrap with compact flex units', () => {
        const timer = scopedBody('.countdown-timer')
        assert.match(timer, /flex-wrap:\s*nowrap/)
        const unit = scopedBody('.timer-unit')
        assert.match(unit, /flex:\s*1\s+1\s+0/, 'units share the card width evenly instead of forcing wraps')
        const minWidth = unit.match(/min-width:\s*([0-9.]+)(px|rem)/)
        assert.ok(minWidth, 'scoped .timer-unit needs a compact min-width')
        const px = parseFloat(minWidth[1]) * (minWidth[2] === 'rem' ? 16 : 1)
        assert.ok(px <= 64, `scoped unit min-width ${px}px must be compact (<= 64px, was 120px)`)
    })

    it('card-scoped separators are opaque so the contrast pair is the painted pair', () => {
        assert.match(scopedBody('.timer-separator'), /opacity:\s*1/)
    })
})

describe('B4: timer numerals clear 4.5:1 in both themes (token-pair math)', () => {
    it('light numerals/separators clear 4.5:1 on the light surface', () => {
        const fg = painted(false)
        const on = ratio(fg, tokenRgb('--color-surface', 'light'))
        assert.ok(on >= 4.5, `light timer ratio ${on.toFixed(2)} must be >= 4.5 (was accent-100 on white, 1.29)`)
    })

    it('dark numerals/separators still clear 4.5:1 on the dark surface (no regression)', () => {
        const fg = painted(true)
        const on = ratio(fg, tokenRgb('--color-surface', 'dark'))
        assert.ok(on >= 4.5, `dark timer ratio ${on.toFixed(2)} must stay >= 4.5`)
    })

    it('negative control: the pre-fix light pair (accent-100 #a5f0e9 on white) fails the same predicate', () => {
        const WHITE = { r: 255, g: 255, b: 255 }
        assert.ok(ratio(resolveHex('#a5f0e9', 'light'), WHITE) < 4.5, 'the old light pair must not pass')
    })
})
})()

// Joined from avatar-contrast.test.ts
;(() => {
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

const primitives = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8')
const tokens = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')

type Rgb = { r: number; g: number; b: number }

const parseHex = (hex: string): Rgb => {
    const h = hex.replace('#', '')
    const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
    return {
        r: parseInt(full.slice(0, 2), 16),
        g: parseInt(full.slice(2, 4), 16),
        b: parseInt(full.slice(4, 6), 16),
    }
}

/** --var values from the FIRST light :root block and dark :root[data-theme] block only. */
function tokenMaps(css: string): { light: Map<string, string>; dark: Map<string, string> } {
    const blockAt = (from: number): string => {
        const open = css.indexOf('{', from)
        const close = css.indexOf('}', open)
        return open > -1 && close > open ? css.slice(open, close) : ''
    }
    const grab = (block: string) => {
        const map = new Map<string, string>()
        for (const m of block.matchAll(/(--[\w-]+):\s*([^;]+);/g)) map.set(m[1], m[2].trim())
        return map
    }
    const darkAt = css.indexOf(':root[data-theme=dark]')
    return {
        light: grab(blockAt(css.indexOf(':root {'))),
        dark: darkAt > -1 ? grab(blockAt(darkAt)) : new Map(),
    }
}

const NAMED: Record<string, Rgb> = { white: { r: 255, g: 255, b: 255 }, black: { r: 0, g: 0, b: 0 } }

/** Resolve a colour token (hex, named, or var(--x) via the theme map) to rgb. */
function resolveColor(value: string, vars: Map<string, string>, seen = new Set<string>()): Rgb | null {
    const v = value.trim()
    if (/^#[0-9a-f]{3,8}$/i.test(v)) return parseHex(v.slice(0, v.length === 4 ? 4 : 7))
    if (NAMED[v]) return NAMED[v]
    const varMatch = v.match(/var\((--[\w-]+)\)/)
    if (varMatch && !seen.has(varMatch[1])) {
        seen.add(varMatch[1])
        const inner = vars.get(varMatch[1])
        return inner ? resolveColor(inner, vars, seen) : null
    }
    return null
}

const lum = (c: Rgb): number => {
    const f = (v: number) => {
        const s = v / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b)
}
const contrast = (a: Rgb, b: Rgb): number => {
    const l1 = lum(a), l2 = lum(b)
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

/**
 * Minimum initials-vs-gradient contrast of the live .avatar rule, per theme.
 * Gradient stops and text colour are read from the rule; var() references
 * resolve through the token maps (dark falls back to light values).
 */
function minAvatarContrast(primitivesCss: string, tokensCss: string): { light: number; dark: number } {
    const body = (primitivesCss.match(/\.avatar\s*\{([^}]*)\}/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '')
    // Stops come from the background declaration only (its var() parens nest,
    // so a [^)]* gradient match would truncate at the first var close).
    const bgAt = body.indexOf('background:')
    const bgDecl = bgAt > -1 ? body.slice(bgAt, body.indexOf(';', bgAt)) : ''
    const stops = [...bgDecl.matchAll(/#[0-9a-f]{3,8}\b|var\(--[\w-]+\)/gi)].map((m) => m[0])
    const colorValue = body.match(/(?:^|;)\s*color:\s*([^;]+);/)?.[1] ?? ''
    const maps = tokenMaps(tokensCss)
    const perTheme = (vars: Map<string, string>) => {
        const fg = resolveColor(colorValue, vars)
        const resolved = stops.map((s) => resolveColor(s, vars)).filter((c): c is Rgb => c !== null)
        if (!fg || resolved.length < stops.length || resolved.length === 0) return 0
        return Math.min(...resolved.map((stop) => contrast(fg, stop)))
    }
    const mergedDark = new Map([...maps.light, ...maps.dark])
    return { light: perTheme(maps.light), dark: perTheme(mergedDark) }
}

describe('avatar initials clear 4.5:1 against every gradient stop, both themes (J-6)', () => {
    it('light initials pass against both stops', () => {
        const { light } = minAvatarContrast(primitives, tokens)
        assert.ok(light >= 4.5, `light minimum contrast ${light.toFixed(2)} must be ≥ 4.5`)
    })

    it('dark initials pass against both stops (no theme flip below the floor)', () => {
        const { dark } = minAvatarContrast(primitives, tokens)
        assert.ok(dark >= 4.5, `dark minimum contrast ${dark.toFixed(2)} must be ≥ 4.5`)
    })

    it('negative control: the pre-fix inverse-on-token-gradient rule fails the same math', () => {
        const oldPrimitives = `.avatar {
    color: var(--color-text-inverse);
    background: linear-gradient(135deg, var(--color-accent-400), var(--color-blue-500));
}`
        const { light, dark } = minAvatarContrast(oldPrimitives, tokens)
        assert.ok(light < 4.5, `white on #20c5b5 must fail (got ${light.toFixed(2)})`)
        assert.ok(dark < 4.5, `near-black on #2080b3 must fail (got ${dark.toFixed(2)})`)
    })
})
})()
