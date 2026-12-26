import { dirname as _dirname, resolve as _resolve } from 'node:path'
import { fileURLToPath as _fileURLToPath } from 'node:url'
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
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('./styles/admin.css', import.meta.url), 'utf8')
const navCss = readFileSync(new URL('./styles/admin-nav.css', import.meta.url), 'utf8')
const submissionsCss = readFileSync(new URL('./styles/submissions.css', import.meta.url), 'utf8')
const layout = readFileSync(new URL('./layouts/AdminLayout.astro', import.meta.url), 'utf8')
const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8')
const mailCss = readFileSync(new URL('./styles/mail.css', import.meta.url), 'utf8')

const page = (name: string) =>
    readFileSync(new URL(`./pages/${name}.astro`, import.meta.url), 'utf8')
const contentPages = ['dashboard', 'claims', 'submissions', 'reviews', 'comments', 'mail']

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`))
    return match?.[1] ?? ''
}

const logoutBody = () => ruleBody(css, /\.logout-btn(?![\w:-])/)
const headerBody = () => ruleBody(css, /\.admin-header(?![\w:-])/)
const statCardBody = () => ruleBody(css, /\.stat-card(?![\w:-])/)
const statValueBody = () => ruleBody(css, /\.stat-value/)
const controlsBody = () => ruleBody(css, /\.dashboard-controls/)
const interestBody = () => ruleBody(css, /\.interest-card(?![\w-])/)
const tableBoxBody = () => ruleBody(css, /\.data-table-container/)
const navBody = () => ruleBody(navCss, /\.admin-nav(?![\w:-])/)
const headingBody = () => ruleBody(css, /\.admin-header h1/)

const inFlowLogout = (body: string) =>
    !/position\s*:\s*(fixed|absolute|sticky)/.test(body) && /margin-left\s*:\s*auto/.test(body)
const solidSurface = (body: string) =>
    /background\s*:\s*var\(--color-surface\)/.test(body) &&
    !/backdrop-filter/.test(body) &&
    !/rgba\(255,\s*255,\s*255/.test(body)

// ---- token resolution (read-only; tokens.css is synced, never edited here) ----
type Rgb = { r: number; g: number; b: number }
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
})
const DARK_FROM = tokens.indexOf(':root[data-theme=dark]')
const tokenHex = (name: string, dark = false): string => {
    const m =
        (dark ? tokens.slice(DARK_FROM) : tokens).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`)) ??
        tokens.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
    assert.ok(m, `${name} token exists${dark ? ' (dark)' : ''}`)
    return m![1]
}
const tokenPx = (name: string): number => {
    const m = tokens.match(new RegExp(`${name}:\\s*([0-9.]+)px`))
    assert.ok(m, `${name} token exists`)
    return parseFloat(m![1])
}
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
const tokenOnToken = (fgToken: string, bgToken: string, dark = false): number =>
    ratio(hexRgb(tokenHex(fgToken, dark)), hexRgb(tokenHex(bgToken, dark)))

describe('B6: Logout lives in the nav flow, never fixed', () => {
    it('AdminLayout nav carries the single logoutBtn after the section links', () => {
        const nav = layout.match(/<nav id="adminNav"[\s\S]*?<\/nav>/)?.[0] ?? ''
        assert.match(nav, /href="\/mail">Mail<\/a>/, 'nav links present')
        assert.match(nav, /<button id="logoutBtn" class="logout-btn" type="button">Logout<\/button>/)
        assert.ok(nav.indexOf('id="logoutBtn"') > nav.indexOf('href="/mail"'), 'logout follows the links in nav flow')
    })

    it('no content page renders its own logout button markup', () => {
        for (const name of contentPages) {
            assert.doesNotMatch(page(name), /<button id="logoutBtn" class="logout-btn"/, `${name} has no page-level logout button`)
        }
    })

    it('.logout-btn is an in-flow right-aligned flex item (margin-left:auto, no fixed/absolute)', () => {
        assert.strictEqual(inFlowLogout(logoutBody()), true, '.logout-btn declares margin-left:auto and no fixed/absolute positioning')
        assert.doesNotMatch(css, /\.logout-btn\s*\{[^}]*position\s*:\s*fixed/, 'base logout rule is not fixed')
    })

    it('negative control: the pre-fix fixed pill fails the in-flow check', () => {
        const fixture = `.logout-btn { position: fixed; top: 2rem; right: 2rem; z-index: 100; }`
        assert.strictEqual(inFlowLogout(fixture), false, 'fixed pill must not pass')
    })

    it('nav right-clearance hack for the fixed pill is gone', () => {
        assert.doesNotMatch(navCss, /10rem|6\.5rem|clear of the fixed/)
        assert.match(navBody(), /padding\s*:\s*0\.75rem 2rem;/, 'equal side padding, no right clearance')
    })
})

describe('B6: one solid surface, no glass, no orbs on content pages', () => {
    it('zero backdrop-filter in admin content CSS (admin, nav, submissions)', () => {
        for (const [name, source] of [['admin.css', css], ['admin-nav.css', navCss], ['submissions.css', submissionsCss]] as const) {
            assert.doesNotMatch(source, /backdrop-filter/, `${name} carries no backdrop-filter`)
        }
    })

    it('no orb/particle selectors or markup remain', () => {
        assert.doesNotMatch(css, /floating-particles|\.particle[-_ ]|particleFloat/)
        for (const name of ['dashboard', 'claims', 'submissions']) {
            assert.doesNotMatch(page(name), /floating-particles|class="particle/, `${name} renders no particles`)
        }
    })

    it('content cards/controls/table/nav sit on the solid token surface with a hairline border', () => {
        for (const [name, body] of [
            ['.admin-header', headerBody()],
            ['.stat-card', statCardBody()],
            ['.dashboard-controls', controlsBody()],
            ['.interest-card', interestBody()],
            ['.data-table-container', tableBoxBody()],
        ] as const) {
            assert.strictEqual(solidSurface(body), true, `${name} is solid --color-surface, no glass`)
            assert.match(body, /border\s*:\s*1px solid var\(--color-border\)/, `${name} hairline border`)
        }
        assert.match(navBody(), /background\s*:\s*var\(--color-surface\)/)
        assert.match(navBody(), /border-bottom\s*:\s*1px solid var\(--color-border\)/)
        assert.doesNotMatch(css, /\.admin-header::before|\.stat-card::before/, 'gradient hairline ornaments deleted')
    })

    it('card radii resolve to <=16px tokens', () => {
        for (const [name, body] of [
            ['.admin-header', headerBody()],
            ['.stat-card', statCardBody()],
            ['.dashboard-controls', controlsBody()],
            ['.interest-card', interestBody()],
            ['.data-table-container', tableBoxBody()],
        ] as const) {
            const m = body.match(/border-radius\s*:\s*var\((--radius-[\w-]+)\)/)
            assert.ok(m, `${name} radius comes from a radius token`)
            assert.ok(tokenPx(m[1]) <= 16, `${name} ${m[1]} <=16px (got ${tokenPx(m[1])}px)`)
        }
    })

    it('negative control: the pre-fix glass card fails the solid-surface check', () => {
        const fixture = `.stat-card { background: rgba(255, 255, 255, 0.08); backdrop-filter: blur(20px); border: 1px solid rgba(255, 255, 255, 0.15); }`
        assert.strictEqual(solidSurface(fixture), false, 'old glass card must not pass')
    })
})

describe('B6: headings and stat numerals are solid text colour, >=4.5:1 both themes', () => {
    it('no content page uses gradient-text (every stop fails on light, see control below)', () => {
        for (const name of contentPages) {
            assert.doesNotMatch(page(name), /gradient-text/, `${name} heading is solid text`)
        }
        assert.doesNotMatch(css, /(?:^|\n)\.gradient-text\s*\{|gradientFlow|statGradient/, 'shared gradient-text/stat rules deleted from admin.css')
    })

    it('.admin-header h1 declares the solid text token on the solid header surface, >=4.5:1 light+dark', () => {
        assert.match(headingBody(), /color\s*:\s*var\(--color-text\)/)
        assert.ok(tokenOnToken('--color-text', '--color-surface') >= 4.5, `light ${tokenOnToken('--color-text', '--color-surface').toFixed(2)}`)
        assert.ok(tokenOnToken('--color-text', '--color-surface', true) >= 4.5, `dark ${tokenOnToken('--color-text', '--color-surface', true).toFixed(2)}`)
    })

    it('mail heading inherits solid text on the page background, >=4.5:1 light+dark (B7 owns mail spacing, not this colour)', () => {
        assert.doesNotMatch(ruleBody(mailCss, /\.mail-head h1/), /gradient|background-clip/)
        assert.ok(tokenOnToken('--color-text', '--color-bg') >= 4.5, `light ${tokenOnToken('--color-text', '--color-bg').toFixed(2)}`)
        assert.ok(tokenOnToken('--color-text', '--color-bg', true) >= 4.5, `dark ${tokenOnToken('--color-text', '--color-bg', true).toFixed(2)}`)
    })

    it('.stat-value is solid text colour (no gradient clip), >=4.5:1 on the stat surface both themes', () => {
        assert.match(statValueBody(), /color\s*:\s*var\(--color-text\)/)
        assert.doesNotMatch(statValueBody(), /linear-gradient|background-clip|color\s*:\s*transparent/)
        assert.ok(tokenOnToken('--color-text', '--color-surface') >= 4.5, `light ${tokenOnToken('--color-text', '--color-surface').toFixed(2)}`)
        assert.ok(tokenOnToken('--color-text', '--color-surface', true) >= 4.5, `dark ${tokenOnToken('--color-text', '--color-surface', true).toFixed(2)}`)
    })

    it('negative control: every old gradient stop fails 4.5:1 on the light surface', () => {
        for (const stop of ['--color-accent-200', '--color-accent-300', '--color-blue-300', '--color-accent-100']) {
            assert.ok(tokenOnToken(stop, '--color-surface') < 4.5, `${stop} on light surface must not pass`)
        }
    })
})

// Joined from contrast-opacity-guard.test.ts
;(() => {
/**
 * Admin opacity contrast guard: ensures steady-state muted text (.admin-header p)
 * and form placeholders (global input/textarea::placeholder and .form-input::placeholder)
 * render at full opacity (opacity: 1) so light-mode contrast stays >= 4.5:1.
 * Runs inside `admin` `bun run lint` via `bun test`.
 */

const adminCss = readFileSync(new URL('./styles/admin.css', new URL('./contrast-opacity-guard.test.ts', import.meta.url)), 'utf8')
const tokensCss = readFileSync(new URL('./styles/tokens.css', new URL('./contrast-opacity-guard.test.ts', import.meta.url)), 'utf8')

const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '')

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

type Rgb = { r: number; g: number; b: number }
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
})
const DARK_FROM = tokensCss.indexOf(':root[data-theme=dark]')
const tokenHex = (name: string, dark = false): string => {
    const m = (dark ? tokensCss.slice(DARK_FROM) : tokensCss).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
    assert.ok(m, `${name} token exists${dark ? ' (dark)' : ''}`)
    return m[1]
}
const over = (top: Rgb, alpha: number, bot: Rgb): Rgb => ({
    r: top.r * alpha + bot.r * (1 - alpha),
    g: top.g * alpha + bot.g * (1 - alpha),
    b: top.b * alpha + bot.b * (1 - alpha),
})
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

describe('admin muted text and placeholder opacity contrast guard', () => {
    it('synced tokens.css sets explicit opacity: 1 on global placeholders', () => {
        assert.strictEqual(
            hasExplicitFullPlaceholderOpacity(tokensCss),
            true,
            'admin/src/styles/tokens.css must explicitly declare opacity: 1 on input::placeholder, textarea::placeholder',
        )
    })

    it('admin.css does not dim .form-input::placeholder or .admin-header p below opacity 1', () => {
        assert.strictEqual(
            hasDimmedOpacity(adminCss, /\.form-input::placeholder/),
            false,
            '.form-input::placeholder must not apply opacity < 1',
        )
        assert.strictEqual(
            hasDimmedOpacity(adminCss, /\.admin-header\s+p/),
            false,
            '.admin-header p must not apply opacity < 1',
        )
    })

    it('muted text at full opacity clears 4.5:1 on admin surfaces in light and dark modes', () => {
        for (const dark of [false, true]) {
            const fg = hexRgb(tokenHex('--color-text-muted', dark))
            for (const bgName of ['--color-surface', '--color-bg'] as const) {
                const bg = hexRgb(tokenHex(bgName, dark))
                const r = ratio(over(fg, 1, bg), bg)
                assert.ok(r >= 4.5, `admin muted on ${bgName} (${dark ? 'dark' : 'light'}): ${r.toFixed(2)}:1 must be >= 4.5:1`)
            }
        }
    })

    it('negative control: reintroducing opacity: 0.75 on ::placeholder or opacity: 0.8 on .admin-header p fails the guard', () => {
        const regressedPlaceholder = 'input::placeholder,\ntextarea::placeholder {\n  color: var(--color-text-muted);\n  opacity: 0.75;\n}'
        assert.strictEqual(hasExplicitFullPlaceholderOpacity(regressedPlaceholder), false)

        const regressedHeader = '.admin-header p {\n  opacity: 0.8;\n  color: var(--color-text-muted);\n}'
        assert.strictEqual(hasDimmedOpacity(regressedHeader, /\.admin-header\s+p/), true)

        const fgLight = hexRgb(tokenHex('--color-text-muted', false))
        const surfaceLight = hexRgb(tokenHex('--color-surface', false))
        assert.ok(ratio(over(fgLight, 0.8, surfaceLight), surfaceLight) < 4.5)
    })
})
})()

// Joined from admin-numeric-fonts.test.ts
;(() => {
const dirname = _dirname; const resolve = _resolve; const fileURLToPath = _fileURLToPath;
/**
 * Guards admin numeric typography: KPI counters, result ranges, interest counts,
 * pagination labels, and numeric/timestamp table cells must use var(--font-mono)
 * with tabular-nums, matching admin/src/styles/mail.css.
 */

const here = dirname(fileURLToPath(import.meta.url))
const adminCssPath = resolve(here, './styles/admin.css')
const adminCss = readFileSync(adminCssPath, 'utf8')

function findRuleBody(css: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`, 'm')
    const match = css.match(re)
    assert.ok(match, `expected CSS rule for "${selector}" in admin/src/styles/admin.css`)
    return match[1]
}

const NUMERIC_SELECTORS = [
    '.stat-value',
    '.result-count',
    '.interest-summary',
    '.interest-label span:last-child',
    '.cell-num',
    '.pagination-info',
]

describe('admin numeric typography', () => {
    for (const selector of NUMERIC_SELECTORS) {
        it(`${selector} uses var(--font-mono) and tabular-nums`, () => {
            const body = findRuleBody(adminCss, selector)
            assert.match(
                body,
                /font-family\s*:\s*var\(--font-mono\)\s*;/,
                `${selector} must declare font-family: var(--font-mono);`,
            )
            assert.match(
                body,
                /font-variant-numeric\s*:\s*tabular-nums\s*;/,
                `${selector} must declare font-variant-numeric: tabular-nums;`,
            )
        })
    }

    it('.stat-value does not use Bebas Neue', () => {
        const body = findRuleBody(adminCss, '.stat-value')
        assert.doesNotMatch(body, /Bebas Neue/i, '.stat-value must not use Bebas Neue')
    })

    it('.cell-num prevents wrapping on numeric and timestamp cells', () => {
        const body = findRuleBody(adminCss, '.cell-num')
        assert.match(
            body,
            /white-space\s*:\s*nowrap\s*;/,
            '.cell-num must declare white-space: nowrap;',
        )
    })

    it('admin table pages tag numeric and timestamp cells with cell-num', () => {
        const pages = [
            './pages/dashboard.astro',
            './pages/claims.astro',
            './pages/submissions.astro',
            './pages/reviews.astro',
        ]
        for (const rel of pages) {
            const source = readFileSync(resolve(here, rel), 'utf8')
            const matches = source.match(/cell-num/g) ?? []
            assert.ok(
                matches.length >= 2,
                `${rel} should apply cell-num to at least 2 numeric/timestamp cells (found ${matches.length})`,
            )
        }
    })
})
})()

// Joined from mail-visuals.test.ts
;(() => {
/**
 * Admin mail panel (AUDIT-1213 B7 / SCR-71, 13 Dec 2026): the "Newsletter
 * roundup" section must sit clear of the reader/list cards above it
 * (margin-top + internal padding, never flush on a border), sender names in
 * list rows must wrap in full (never ellipsis-truncated — names matter),
 * roundup fields are compact stacked fields with no native resize chrome
 * and real spacing around the Preview/Send buttons, and the mail header is
 * the shared solid `.admin-header` slab every other admin page uses.
 * Choice named: compact stacked fields (not two-column) — each roundup line
 * is "Name | tagline | URL" and needs full width; two columns would force
 * horizontal scrolling. Heights come from the rows attributes once the
 * 140px reply-field minimum no longer applies to these fields.
 * FSA-05d arm/send behaviour is pinned separately (newsletter-send-ui).
 * House pattern mirrors chrome-visuals.test.ts. Tokens read, never edited.
 */

const mailCss = readFileSync(new URL('./styles/mail.css', import.meta.url), 'utf8')
const adminCss = readFileSync(new URL('./styles/admin.css', import.meta.url), 'utf8')
const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8')
const page = readFileSync(new URL('./pages/mail.astro', import.meta.url), 'utf8')

/** Bodies of every rule whose selector list contains `exact` as a whole selector, joined. */
function ruleForExact(source: string, exact: string): string {
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '')
    const bodies: string[] = []
    for (const m of stripped.matchAll(/[^{}]+\{([^}]*)\}/g)) {
        const selectorList = m[0].slice(0, m[0].indexOf('{'))
        const parts = selectorList.split(',').map((s) => s.trim())
        if (parts.includes(exact)) bodies.push(m[1])
    }
    return bodies.join('\n')
}
const panelBody = () => ruleForExact(mailCss, '.newsletter-panel')
const roundupTextareaBody = () => ruleForExact(mailCss, '.newsletter-panel textarea')
const pageTextareaBody = () => ruleForExact(mailCss, '.mail-page textarea')
const rowFromBody = () => ruleForExact(mailCss, '.mail-row-from')
const adminHeaderBody = () => ruleForExact(adminCss, '.admin-header')

function tokenPx(name: string): number {
    const m =
        tokens.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([0-9.]+)px`)) ??
        tokens.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*([0-9.]+)rem`))
    assert.ok(m, `${name} token exists`)
    const pxVariant = tokens.includes(`${name}:`) && /px/.test(m[0])
    return pxVariant ? parseFloat(m[1]) : parseFloat(m[1]) * 16
}
const spacingToken = (body: string, prop: string): number => {
    const m = body.match(new RegExp(`${prop}\\s*:\\s*var\\((--space-[\\w-]+)\\)`))
    assert.ok(m, `${prop} comes from a spacing token in: ${body.slice(0, 120)}`)
    return tokenPx(m[1])
}

const roundupSpaced = (body: string) =>
    /margin-top\s*:\s*var\(--space-/.test(body) && /padding\s*:\s*var\(--space-/.test(body)
const senderWraps = (body: string) =>
    !/text-overflow\s*:\s*ellipsis/.test(body) &&
    !/white-space\s*:\s*nowrap/.test(body) &&
    !/overflow\s*:\s*hidden/.test(body) &&
    /overflow-wrap\s*:\s*(anywhere|break-word)/.test(body)
const resizeNone = (body: string) => /resize\s*:\s*none/.test(body)
const compactField = (body: string) =>
    resizeNone(body) && /min-height\s*:\s*(0|auto)\b/.test(body)
const usesSlabHeader = (markup: string) =>
    /<div class="admin-header"/.test(markup) && !/class="mail-head"/.test(markup)

// ---- token contrast for the slab heading (same pair B6 pins) ----
type Rgb = { r: number; g: number; b: number }
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
})
const DARK_FROM = tokens.indexOf(':root[data-theme=dark]')
const tokenHex = (name: string, dark = false): string => {
    const m =
        (dark ? tokens.slice(DARK_FROM) : tokens).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`)) ??
        tokens.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
    assert.ok(m, `${name} token exists${dark ? ' (dark)' : ''}`)
    return m![1]
}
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
const tokenOnToken = (fg: string, bg: string, dark = false): number =>
    ratio(hexRgb(tokenHex(fg, dark)), hexRgb(tokenHex(bg, dark)))

describe('B7: newsletter roundup is spaced clear of the cards above', () => {
    it('roundup section carries margin-top + internal padding from spacing tokens', () => {
        const body = panelBody()
        assert.ok(body, '.newsletter-panel rule exists in mail.css')
        assert.strictEqual(roundupSpaced(body), true, 'margin-top and padding both spacing tokens')
        assert.ok(spacingToken(body, 'margin-top') >= 16, `margin-top ${spacingToken(body, 'margin-top')}px >= 16px`)
        assert.ok(spacingToken(body, 'padding') >= 16, `padding ${spacingToken(body, 'padding')}px >= 16px`)
    })

    it('negative control: the pre-fix panel (shared .mail-panel only) fails spacing', () => {
        assert.strictEqual(roundupSpaced('background: var(--color-surface); border: 1px solid var(--color-border);'), false)
    })

    it('panel layout spaces its children (buttons never flush on a field or border)', () => {
        const body = panelBody()
        assert.match(body, /display\s*:\s*grid/, 'roundup children lay out on a grid gap')
        assert.ok(spacingToken(body, 'gap') >= 12, `gap ${spacingToken(body, 'gap')}px >= 12px`)
    })
})

describe('B7: sender names wrap in full, never ellipsis-truncated', () => {
    it('.mail-row-from has no ellipsis/nowrap/hidden truncation and wraps long addresses', () => {
        const body = rowFromBody()
        assert.ok(body, '.mail-row-from rule exists')
        assert.strictEqual(senderWraps(body), true, `.mail-row-from wraps: ${body.slice(0, 160)}`)
    })

    it('negative control: the pre-fix single-line row header fails the wrap check', () => {
        const fixture = 'overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0;'
        assert.strictEqual(senderWraps(fixture), false, 'ellipsis truncation must not pass')
    })
})

describe('B7: roundup fields are compact, no native resize chrome', () => {
    it('mail textareas declare resize:none (no native handle on the custom pane)', () => {
        assert.strictEqual(resizeNone(pageTextareaBody()), true, '.mail-page textarea resize:none')
        assert.doesNotMatch(mailCss, /resize\s*:\s*vertical/, 'no resize:vertical left in mail.css')
    })

    it('roundup textareas are compact: resize none and no reply-sized minimum height', () => {
        const body = roundupTextareaBody()
        assert.ok(body, '.newsletter-panel textarea rule exists in mail.css')
        assert.strictEqual(compactField(body), true, `compact roundup field: ${body.slice(0, 160)}`)
    })

    it('negative control: the pre-fix vertical-resize / min-height field fails compactness', () => {
        assert.strictEqual(compactField('resize: vertical; min-height: 140px;'), false)
        assert.strictEqual(resizeNone('resize: vertical;'), false)
    })

    it('roundup fields keep their content rows (5/3/1), sized by rows not a forced minimum', () => {
        assert.match(page, /id="newsletterRising" rows="5"/)
        assert.match(page, /id="newsletterDeals" rows="3"/)
        assert.match(page, /id="newsletterUnderdog" rows="1"/)
    })
})

describe('B7: mail header is the shared solid slab, like every other admin page', () => {
    it('mail page header uses the shared .admin-header slab classes', () => {
        assert.strictEqual(usesSlabHeader(page), true, 'markup uses class="admin-header", no bare mail-head')
        assert.doesNotMatch(mailCss, /\.mail-head(?![\w-])/, 'bare right-floating .mail-head rules deleted')
    })

    it('.admin-header is the solid surface slab (surface + hairline + radius token)', () => {
        const body = adminHeaderBody()
        assert.match(body, /background\s*:\s*var\(--color-surface\)/)
        assert.match(body, /border\s*:\s*1px solid var\(--color-border\)/)
        assert.match(body, /border-radius\s*:\s*var\(--radius-lg\)/)
    })

    it('slab heading text clears 4.5:1 on the slab surface in both themes', () => {
        assert.ok(tokenOnToken('--color-text', '--color-surface') >= 4.5, `light ${tokenOnToken('--color-text', '--color-surface').toFixed(2)}`)
        assert.ok(tokenOnToken('--color-text', '--color-surface', true) >= 4.5, `dark ${tokenOnToken('--color-text', '--color-surface', true).toFixed(2)}`)
    })

    it('negative control: the pre-fix bare header markup fails the slab check', () => {
        assert.strictEqual(usesSlabHeader('<div class="mail-head"><h1>Mail</h1><p>x</p></div>'), false)
    })
})

describe('minors sweep: mail subject lines wrap in full, like senders (B7 follow-up)', () => {
    const subjectBody = () => ruleForExact(mailCss, '.mail-row-subject')

    it('subject row has no ellipsis/nowrap/hidden truncation and wraps anywhere', () => {
        const body = subjectBody()
        assert.ok(body, '.mail-row-subject rule exists')
        assert.doesNotMatch(body, /text-overflow\s*:\s*ellipsis/)
        assert.doesNotMatch(body, /white-space\s*:\s*nowrap/)
        assert.doesNotMatch(body, /overflow\s*:\s*hidden/)
        assert.match(body, /overflow-wrap\s*:\s*anywhere/)
    })

    it('negative control: the pre-fix ellipsis subject row fails the wrap predicate', () => {
        const pre = 'overflow: hidden; text-overflow: ellipsis; white-space: nowrap;'
        assert.ok(/text-overflow\s*:\s*ellipsis/.test(pre) && !/overflow-wrap\s*:\s*anywhere/.test(pre))
    })
})
})()

// Joined from login-visuals.test.ts
;(() => {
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

const css = readFileSync(new URL('./styles/admin.css', import.meta.url), 'utf8')
const loginPage = readFileSync(new URL('./pages/index.astro', import.meta.url), 'utf8')
const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8')

const loginStart = css.indexOf('LOGIN PAGE STYLES')
const loginEnd = css.indexOf('DASHBOARD STYLES')
assert.ok(loginStart >= 0 && loginEnd > loginStart, 'login/dashboards css banners exist')
const loginCss = css.slice(loginStart, loginEnd)

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`))
    return match?.[1] ?? ''
}

const cardBody = () => ruleBody(loginCss, /\.login-card(?![\w:-])/)
const containerBody = () => ruleBody(loginCss, /\.login-container/)
const headingBody = () => ruleBody(loginCss, /\.login-card h1/)
const formGroupBody = () => ruleBody(loginCss, /\.login-card \.form-group/)
const inputBody = () => ruleBody(loginCss, /(?:^|\n)\.form-input(?![\w-])/)
const buttonBody = () => ruleBody(loginCss, /\.btn-primary(?![\w-])/)
const errorBody = () => ruleBody(loginCss, /\.error-message/)

// ---- token resolution (read-only; tokens.css is synced, never edited here) ----
type Rgb = { r: number; g: number; b: number }
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
})
const DARK_FROM = tokens.indexOf(':root[data-theme=dark]')
const tokenHex = (name: string, dark = false): string => {
    const m = (dark ? tokens.slice(DARK_FROM) : tokens).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
    assert.ok(m, `${name} token exists${dark ? ' (dark)' : ''}`)
    return m![1]
}
const tokenPx = (name: string): number => {
    const m = tokens.match(new RegExp(`${name}:\\s*([0-9.]+)px`))
    assert.ok(m, `${name} token exists`)
    return parseFloat(m![1])
}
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

const solidCard = (body: string) =>
    /background:\s*var\(--color-surface\)/.test(body) &&
    /border:\s*1px solid var\(--color-border\)/.test(body) &&
    !/backdrop-filter/.test(body)
const columnForm = (body: string) => /flex-direction:\s*column/.test(body)

describe('B5: login route carries no glass, orbs or gradient heading', () => {
    it('markup has no orb / gradient-text / check-tile', () => {
        assert.doesNotMatch(loginPage, /floating-orbs|class="orb|gradient-text/)
        assert.doesNotMatch(loginPage, /M12 2C6\.48/, 'filled check-tile svg is gone')
        assert.match(loginPage, /<h1>Admin Login<\/h1>/, 'heading is plain solid text')
    })

    it('markup shows the knot mark at display size', () => {
        assert.match(loginPage, /logo-y-knot-transparent\.png/)
        assert.match(loginPage, /<img[^>]*width="48"[^>]*height="48"/)
    })

    it('login css has no backdrop-filter and no orb rules anywhere in admin.css', () => {
        assert.doesNotMatch(loginCss, /backdrop-filter/, 'no glass on the login route styles')
        assert.doesNotMatch(css, /floating-orbs|\.orb[- ]|orbFloat|backgroundFlow/, 'login-only orb/glow rules deleted from admin.css')
        assert.doesNotMatch(loginCss, /logoPulse/, 'pulsing glow tile animation gone')
    })

    it('negative control: the pre-fix glass card fails the solid-surface check', () => {
        const fixture = `.login-card { background: rgba(255, 255, 255, 0.08); backdrop-filter: blur(32px); border: 1px solid rgba(255, 255, 255, 0.15); border-radius: clamp(1.5rem, 3vw, 2.5rem); }`
        assert.strictEqual(solidCard(fixture), false, 'old glass card must not pass')
    })
})

describe('B5: login card is a solid token surface, radius <=16px', () => {
    it('pins token surface + hairline border on .login-card', () => {
        assert.strictEqual(solidCard(cardBody()), true, '.login-card uses --color-surface / --color-border, no backdrop-filter')
    })

    it('pins the card radius token at <=16px', () => {
        const m = cardBody().match(/border-radius:\s*var\((--radius-[\w-]+)\)/)
        assert.ok(m, '.login-card radius comes from a radius token')
        assert.ok(tokenPx(m![1]) <= 16, `${m[1]} resolves to <=16px (got ${tokenPx(m[1])}px)`)
    })

    it('login container is the plain token background (no glow layers)', () => {
        assert.match(containerBody(), /background:\s*var\(--color-bg\)/)
        assert.doesNotMatch(containerBody(), /background-image|gradient-radial|animation:/)
    })
})

describe('B5: heading solid text clears 4.5:1 on the card surface, both themes', () => {
    const headingToken = (): string => {
        const m = headingBody().match(/color:\s*var\((--[\w-]+)\)/)
        assert.ok(m, '.login-card h1 declares a token text colour')
        return m![1]
    }
    const surfaceToken = (): string => {
        const m = cardBody().match(/background:\s*var\((--[\w-]+)\)/)
        assert.ok(m, '.login-card background is a token surface')
        return m![1]
    }

    it('light: heading token on surface token clears 4.5:1', () => {
        const fg = hexRgb(tokenHex(headingToken()))
        const bg = hexRgb(tokenHex(surfaceToken()))
        assert.ok(ratio(fg, bg) >= 4.5, `light heading ratio ${ratio(fg, bg).toFixed(2)} >= 4.5`)
    })

    it('dark: heading token on surface token clears 4.5:1', () => {
        const fg = hexRgb(tokenHex(headingToken(), true))
        const bg = hexRgb(tokenHex(surfaceToken(), true))
        assert.ok(ratio(fg, bg) >= 4.5, `dark heading ratio ${ratio(fg, bg).toFixed(2)} >= 4.5`)
    })

    it('negative control: the old bright accent word fails on the light surface', () => {
        const pale = hexRgb(tokenHex('--color-accent-200'))
        const lightSurface = hexRgb(tokenHex('--color-surface'))
        assert.ok(ratio(pale, lightSurface) < 4.5, 'accent-200 on the light surface must not pass')
    })
})

describe('B5: one aligned form column (label above, input and button full width)', () => {
    it('label sits above the input in the markup', () => {
        const labelAt = loginPage.indexOf('for="password"')
        const inputAt = loginPage.indexOf('id="password"')
        assert.ok(labelAt >= 0 && inputAt > labelAt, 'label precedes input in the form group')
    })

    it('the form group is a column, never the shared flex row', () => {
        assert.strictEqual(columnForm(formGroupBody()), true, '.login-card .form-group declares flex-direction: column')
        assert.match(ruleBody(loginCss, /\.form-label/), /display:\s*block/)
    })

    it('negative control: the shared row form-group fails the column check', () => {
        const fixture = `.form-group { display: flex; gap: 1rem; align-items: stretch; }`
        assert.strictEqual(columnForm(fixture), false, 'tokens flex-row must not pass as a column')
    })

    it('input is full-width on the token input surface, no glass', () => {
        assert.match(inputBody(), /width:\s*100%/)
        assert.match(inputBody(), /background:\s*var\(--input-bg\)/)
        assert.doesNotMatch(inputBody(), /backdrop-filter/)
    })

    it('input and button share the same control height', () => {
        assert.match(ruleBody(loginCss, /\.login-card \.form-input/), /height:\s*var\(--input-height-lg\)/)
        assert.match(buttonBody(), /height:\s*var\(--input-height-lg\)/)
    })

    it('submit button is the same width as the input, on the token primary', () => {
        assert.match(buttonBody(), /width:\s*100%/)
        assert.match(buttonBody(), /background:\s*var\(--btn-primary-bg\)/)
        assert.doesNotMatch(buttonBody(), /linear-gradient\(|backdrop-filter|animation:/)
    })

    it('error message is a solid token surface, no glass', () => {
        assert.doesNotMatch(errorBody(), /backdrop-filter/)
        assert.match(errorBody(), /background:\s*var\(--color-error-container\)/)
    })
})
})()
