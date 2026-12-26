import { readFileSync } from 'node:fs'
import { buildScoreBadgeHtml as _bsbhCL } from './embed-badges'
import { extractCssRuleBlocks as _ecrbCL, readSource as _rsCL, stripAstroComments as _sacCL, stripCssComments as _sccCL } from './guard-helpers'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    buildEditorsPickBadgeHtml,
    buildRankBadgeHtml,
    buildScoreBadgeHtml,
    buildVerifiedBadgeHtml,
    embedProfileUrl,
} from './embed-badges'

describe('embedProfileUrl', () => {
    it('bakes UTM params into the profile link', () => {
        assert.strictEqual(
            embedProfileUrl('sites', 'arcade-atlas'),
            'https://www.whyknot.live/sites/arcade-atlas/?utm_source=embed&utm_medium=badge&utm_campaign=whyknot-badges',
        )
    })
})

describe('score badge snippet', () => {
    const input = { slug: 'arcade-atlas', name: 'Arcade Atlas', score: 96 }

    it('contains the score, the site link and UTM', () => {
        const html = buildScoreBadgeHtml(input)
        assert.ok(html.includes('>96</span>'))
        assert.ok(html.includes(embedProfileUrl('sites', 'arcade-atlas').replace(/&/g, '&amp;')))
        assert.ok(html.includes('target="_blank"'))
        assert.ok(html.includes('rel="noopener noreferrer"'))
    })

    it('auto theme ships a prefers-color-scheme override; light theme does not', () => {
        const auto = buildScoreBadgeHtml(input, { theme: 'auto' })
        assert.ok(auto.includes('@media (prefers-color-scheme:dark)'))
        const light = buildScoreBadgeHtml(input, { theme: 'light' })
        assert.ok(!light.includes('prefers-color-scheme'))
        const dark = buildScoreBadgeHtml(input, { theme: 'dark' })
        assert.ok(!dark.includes('prefers-color-scheme'))
        assert.ok(dark.includes('#163330'))
    })

    it('sizes change the box metrics', () => {
        const sm = buildScoreBadgeHtml(input, { size: 'sm' })
        const lg = buildScoreBadgeHtml(input, { size: 'lg' })
        assert.ok(sm.includes('font-size:10px'))
        assert.ok(lg.includes('font-size:14px'))
        assert.notStrictEqual(sm, lg)
    })

    it('never contains a script — zero-JS by contract', () => {
        assert.ok(!buildScoreBadgeHtml(input).includes('<script'))
        assert.ok(!buildVerifiedBadgeHtml({ slug: 'arcade-atlas', name: 'Arcade Atlas' }).includes('<script'))
    })
})

describe('verified badge snippet', () => {
    it('renders a checkmark and the verified label', () => {
        const html = buildVerifiedBadgeHtml({ slug: 'arcade-atlas', name: 'Arcade Atlas' })
        assert.ok(html.includes('polyline'))
        assert.ok(html.includes('Verified on WhyKnot'))
    })
})

describe('editor\'s pick badge snippet', () => {
    const base = { slug: 'nova-pad', name: 'Nova Pad', rank: 4 }

    it('renders only for launches that carry the badge', () => {
        assert.ok(buildEditorsPickBadgeHtml({ ...base, badge: "Editor's Pick" }).includes("Editor's Pick"))
        assert.strictEqual(buildEditorsPickBadgeHtml({ ...base, badge: 'Screened' }), '')
        assert.strictEqual(buildEditorsPickBadgeHtml(base), '')
    })
})

describe('rank badge snippet', () => {
    it('renders the rank and the launch link', () => {
        const html = buildRankBadgeHtml({ slug: 'nova-pad', name: 'Nova Pad', rank: 4 })
        assert.ok(html.includes('#4'))
        assert.ok(html.includes(embedProfileUrl('launches', 'nova-pad').replace(/&/g, '&amp;')))
    })

    it('default (no week scope) keeps the /badges stored-rank byte shape', () => {
        // M1 guard: the route twin in badges.astro passes no week opt, so its
        // snippet must stay byte-identical to the stored-rank shape. M2: the
        // shape now carries an explicit space between accent and muted spans
        // (count+label spacing, AUDIT-1213 M2) — the pin tracks that shape.
        const html = buildRankBadgeHtml({ slug: 'nova-pad', name: 'Nova Pad', rank: 4 })
        assert.ok(html.includes('<span class="wk-embed-accent">#4</span> <span class="wk-embed-muted">on WhyKnot</span>'))
        assert.ok(!html.includes('Week '))
    })

    it('week scope carries the week denominator and key in the badge text', () => {
        // Chosen week-variant text (M1): accent "#N of M", muted
        // "Week YYYY-Www on WhyKnot" — never a bare global-looking "#N".
        const html = buildRankBadgeHtml(
            { slug: 'gamma', name: 'Gamma', rank: 2 },
            { week: { total: 3, week: '2026-W48' } },
        )
        assert.ok(html.includes('<span class="wk-embed-accent">#2 of 3</span> <span class="wk-embed-muted">Week 2026-W48 on WhyKnot</span>'))
        assert.ok(!html.includes('<span class="wk-embed-accent">#2</span>'))
    })
})

// Joined from fix-f2f3-badges.test.ts
;(() => {
/**
 * F2F3-1 (AUDIT-1213 F2/F3 evidence, 13 Dec 2026): the /badges unknown-slug
 * warning could never paint. The page read `?slug=`/`?launch=` from
 * `Astro.url.searchParams` in frontmatter, but the site builds
 * `output: 'static'`, so at prerender there is no query string and both
 * slugs were always '' — every real deep link silently showed the example
 * gallery instead of the maker's own badges (same defect class as SCR-50,
 * fixed there by a runtime swap).
 *
 * Fix shape pinned here, SCR-50 pattern: the example gallery stays the
 * server-rendered no-JS default; a bundled runtime script reads the params
 * client-side, unhides the warning when a slug is present-but-unknown, and
 * swaps in the known entity's own cards when the slug resolves.
 *
 * Source guards + one extracted-helper behaviour pin, house pattern.
 * Mutants (build-time read / warning never unhidden) must fail the same checks.
 */

const page = readFileSync(new URL('../pages/badges.astro', import.meta.url), 'utf8')

interface SlugDecision {
    siteUnknown: boolean
    launchUnknown: boolean
}

function loadBadgeSlugDecision(pageSource: string): (
    siteSlug: string,
    launchSlug: string,
    siteSlugs: string[],
    launchSlugs: string[],
) => SlugDecision {
    const start = pageSource.indexOf('/* badgeSlugDecision:start */')
    const end = pageSource.indexOf('/* badgeSlugDecision:end */')
    assert.ok(start >= 0 && end > start, 'badges page must keep the badgeSlugDecision helper between its markers')
    const body = pageSource.slice(start, end)
    const fn = new Function(`${body}\nreturn badgeSlugDecision;`)() as (
        siteSlug: string,
        launchSlug: string,
        siteSlugs: string[],
        launchSlugs: string[],
    ) => SlugDecision
    assert.equal(typeof fn, 'function', 'extracted badgeSlugDecision must be a function')
    return fn
}

const decision = loadBadgeSlugDecision(page)

describe('F2F3-1 badges: slug is read at runtime, never at build time', () => {
    it('never reads slug/launch from Astro.url in frontmatter (static build)', () => {
        assert.ok(!/Astro\.url\.searchParams\.get\('slug'\)/.test(page), 'build-time slug read is the dead-warning defect')
        assert.ok(!/Astro\.url\.searchParams\.get\('launch'\)/.test(page), 'build-time launch read is the dead-warning defect')
    })

    it('reads both params from the live URL in the runtime script', () => {
        assert.match(page, /new URLSearchParams\(window\.location\.search\)/, 'runtime param read (SCR-50 pattern)')
        assert.match(page, /\.get\('slug'\)/, 'runtime ?slug= read present')
        assert.match(page, /\.get\('launch'\)/, 'runtime ?launch= read present')
    })

    it('negative control: the pre-fix frontmatter reads fail the build-time pin', () => {
        const oldLines = [
            "const siteSlug = Astro.url.searchParams.get('slug') ?? '';",
            "const launchSlug = Astro.url.searchParams.get('launch') ?? '';",
        ].join('\n')
        assert.match(oldLines, /Astro\.url\.searchParams\.get\('slug'\)/)
        assert.match(oldLines, /Astro\.url\.searchParams\.get\('launch'\)/)
        assert.ok(!/new URLSearchParams\(window\.location\.search\)/.test(oldLines), 'pre-fix page had no runtime read')
    })
})

describe('F2F3-1 badges: unknown-vs-known decision (extracted helper)', () => {
    const siteSlugs = ['fixture.example.com', 'arcade-atlas']
    const launchSlugs = ['fixture-launch']

    it('flags a present-but-unknown launch slug (the ?launch=bogus case)', () => {
        assert.deepEqual(decision('', 'bogus', siteSlugs, launchSlugs), {
            siteUnknown: false,
            launchUnknown: true,
        })
    })

    it('flags a present-but-unknown site slug', () => {
        assert.deepEqual(decision('bogus', '', siteSlugs, launchSlugs), {
            siteUnknown: true,
            launchUnknown: false,
        })
    })

    it('leaves known slugs on the preview path (no warning)', () => {
        assert.deepEqual(decision('arcade-atlas', 'fixture-launch', siteSlugs, launchSlugs), {
            siteUnknown: false,
            launchUnknown: false,
        })
    })

    it('leaves the plain page (no params) on the example gallery', () => {
        assert.deepEqual(decision('', '', siteSlugs, launchSlugs), {
            siteUnknown: false,
            launchUnknown: false,
        })
    })

    it('negative control: an always-false decision would swallow the bogus slug', () => {
        const alwaysFalse: typeof decision = () => ({ siteUnknown: false, launchUnknown: false })
        assert.equal(alwaysFalse('', 'bogus', siteSlugs, launchSlugs).launchUnknown, false, 'mutant hides the warning the pin requires')
    })
})

describe('F2F3-1 badges: warning paints at runtime, gallery stays the no-JS default', () => {
    it('server-renders both warnings hidden (no-JS paints no false warning)', () => {
        assert.match(page, /data-unknown-site[^>]*\bhidden\b/, 'site warning ships hidden for the runtime swap')
        assert.match(page, /data-unknown-launch[^>]*\bhidden\b/, 'launch warning ships hidden for the runtime swap')
        assert.match(page, /No site with that slug/, 'site warning copy present')
        assert.match(page, /No launch with that slug/, 'launch warning copy present')
    })

    it('the runtime script unhides the warning the decision flags', () => {
        assert.match(page, /badgeSlugDecision\(/, 'script consults the decision helper')
        assert.match(page, /data-unknown-site/, 'script targets the site warning')
        assert.match(page, /data-unknown-launch/, 'script targets the launch warning')
        assert.match(page, /\.hidden = false/, 'script unhides the flagged warning')
    })

    it('server-renders the example gallery as the default (no-JS honest)', () => {
        assert.match(page, /Showing an <strong>example<\/strong>/, 'example note stays in the SSR HTML')
        assert.match(page, /data-badge-card/, 'example cards stay server-rendered')
        // The pre-fix page showed the example for EVERY deep link; the fix
        // must still default to it when no slug is given.
        assert.deepEqual(decision('', '', ['arcade-atlas'], ['fixture-launch']), {
            siteUnknown: false,
            launchUnknown: false,
        })
    })
})

describe('F2F3-1 badges: known slug swaps in its own cards at runtime', () => {
    it('ships the entity descriptors the runtime lookup resolves against', () => {
        assert.match(page, /id="badge-entities"/, 'descriptor payload ships with the page')
        assert.match(page, /isCurrentlyVerified\(s\)/, 'verified state is baked per site descriptor')
    })

    it('builds known-entity snippets client-side with the shared builders', () => {
        const scriptAt = page.lastIndexOf('<script')
        assert.ok(scriptAt > 0, 'runtime script present')
        const script = page.slice(scriptAt)
        assert.match(script, /buildScoreBadgeHtml/, 'score snippets built in the runtime path')
        assert.match(script, /buildRankBadgeHtml/, 'rank snippets built in the runtime path')
        assert.match(script, /data-context-note/, 'known path paints the Badges-for note')
    })
})
})()

// Joined from count-label-spacing.test.ts
;(() => {
const buildScoreBadgeHtml = _bsbhCL; const extractCssRuleBlocks = _ecrbCL; const readSource = _rsCL; const stripAstroComments = _sacCL; const stripCssComments = _sccCL;

const read = (rel: string) => readSource(import.meta.url, rel)
const topics = () => read('../pages/topics/index.astro')
const makerCard = () => read('../components/MakerCard.astro')
const primitives = () => read('../styles/components/primitives.css')
const editorsPicks = () => read('../pages/editors-picks/index.astro')
const tabs = () => read('../components/LaunchBoardTabs.astro')

const hasTopicsCountSpacing = (src: string): boolean => {
    const clean = stripAstroComments(src)
    return (
        /<span class="collection-num">\{topic\.live\}<\/span><span>site\{topic\.live === 1 \? '' : 's'\}<\/span>/.test(clean) &&
        /\.collection-count\s*\{[^}]*display:\s*inline-flex[^}]*gap:\s*0\.5em/.test(clean)
    )
}

const hasMakerCardStatSpacing = (src: string): boolean => {
    const clean = stripAstroComments(src)
    return (
        /<span class="stat-pair"><span class="stat-num">\{products\}<\/span>\s*<span class="stat-label">products<\/span><\/span>/.test(clean) &&
        /<span class="stat-pair"><span class="stat-num">\{launches\}<\/span>\s*<span class="stat-label">launches<\/span><\/span>/.test(clean) &&
        /\.stat-pair\s*\{[^}]*display:\s*inline-flex[^}]*gap:\s*0\.45em/.test(clean)
    )
}

const hasProvenanceSpacing = (primitivesSrc: string, editorsSrc: string): boolean => {
    const cleanCss = stripCssComments(primitivesSrc)
    const sourceLine = extractCssRuleBlocks(cleanCss, /^\.source-line$/)
    const metaRow = extractCssRuleBlocks(cleanCss, /^\.card-meta-row$/)
    return (
        sourceLine.some((b) => /display:\s*inline-flex/.test(b) && /gap:\s*var\(--space-2\)/.test(b)) &&
        /<SourceLine source="editor" \/>/.test(stripAstroComments(editorsSrc)) &&
        metaRow.some((b) => /display:\s*flex/.test(b) && /gap:\s*var\(--space-2\)/.test(b))
    )
}

const hasTabLabelGap = (src: string): boolean =>
    /\.tab\s*\{[^}]*gap:\s*0\.5em/.test(stripAstroComments(src))

describe('count+label spacing (AUDIT-1213 M2)', () => {
    it('topics card: number and word are separate spans with a flex gap', () => {
        assert.strictEqual(hasTopicsCountSpacing(topics()), true)
    })

    it('negative control: collapsing topics count gap fails the guard', () => {
        assert.strictEqual(hasTopicsCountSpacing(topics().replace('gap: 0.5em', 'gap: 0')), false)
    })

    it('MakerCard stats: each pair is a flex row with gap, not a whitespace node', () => {
        assert.strictEqual(hasMakerCardStatSpacing(makerCard()), true)
    })

    it('negative control: removing .stat-pair gap fails the guard', () => {
        assert.strictEqual(hasMakerCardStatSpacing(makerCard().replace('gap: 0.45em', 'gap: 0')), false)
    })

    it('provenance: shared .source-line gap is a full space token; editors row keeps its gap', () => {
        assert.strictEqual(hasProvenanceSpacing(primitives(), editorsPicks()), true)
    })

    it('negative control: shrinking .source-line gap back to 0.45ch fails the guard', () => {
        assert.strictEqual(
            hasProvenanceSpacing('.source-line { display: inline-flex; gap: 0.45ch; } .card-meta-row { display: flex; gap: var(--space-2); }', '<SourceLine source="editor" />'),
            false,
        )
    })

    it('launch board tabs: label and count gap is at least half an em', () => {
        assert.strictEqual(hasTabLabelGap(tabs()), true)
    })

    it('negative control: shrinking .tab gap to 0.35em fails the guard', () => {
        assert.strictEqual(hasTabLabelGap('<style>.tab { gap: 0.35em; }</style>'), false)
    })

    it('embed badge snippet: gap lives in the snippet CSS and a space sits between spans', () => {
        const html = buildScoreBadgeHtml({ slug: 'arcade-atlas', name: 'Arcade Atlas', score: 92 })
        assert.ok(html.includes('gap:8px'), 'md snippet CSS must carry gap:8px in its own <style>')
        assert.ok(
            html.includes('</span> <span class="wk-embed-muted">WhyKnot score</span>'),
            'score snippet inner HTML must carry an explicit space between accent and muted spans',
        )
        const sm = buildScoreBadgeHtml({ slug: 'arcade-atlas', name: 'Arcade Atlas', score: 92 }, { size: 'sm' })
        assert.ok(sm.includes('gap:6px'), 'sm snippet CSS must carry gap:6px')
        const lg = buildScoreBadgeHtml({ slug: 'arcade-atlas', name: 'Arcade Atlas', score: 92 }, { size: 'lg' })
        assert.ok(lg.includes('gap:10px'), 'lg snippet CSS must carry gap:10px')
    })
})
})()
