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

describe('J-5/J-15: dark link token holds >= 4.5:1 on bg and surface (measured blue-300 chain)', () => {
    it('dark --color-link clears 4.5:1 on --color-bg and on --color-surface', () => {
        const link = tokenRgb('--color-link', 'dark')
        assert.ok(ratio(link, tokenRgb('--color-bg', 'dark')) >= 4.5, 'dark link on dark bg')
        assert.ok(ratio(link, tokenRgb('--color-surface', 'dark')) >= 4.5, 'dark link on dark surface (admin table / FAQ card)')
    })

    it('light --color-link regression pin: still clears 4.5:1 on light bg', () => {
        assert.ok(ratio(tokenRgb('--color-link', 'light'), tokenRgb('--color-bg', 'light')) >= 4.5)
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

    it('light primary button pairs stay >= 4.5:1 (regression pin)', () => {
        const fg = btnRgb('--btn-primary-fg', 'light')
        assert.ok(ratio(fg, btnRgb('--btn-primary-bg', 'light')) >= 4.5, 'light primary rest')
        assert.ok(ratio(fg, btnRgb('--btn-primary-bg-hover', 'light')) >= 4.5, 'light primary hover')
    })

    it('negative control: white on accent-400 (2.16:1, the carry-out ceiling) fails the same predicate', () => {
        assert.ok(ratio(WHITE, tokenRgb('--color-accent-400', 'dark')) < 4.5, 'the pre-fix dark primary pair must not pass')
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
