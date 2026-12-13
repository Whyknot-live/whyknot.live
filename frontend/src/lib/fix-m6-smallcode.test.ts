/**
 * AUDIT-1213 M6 small-code bundle pins (13 Dec 2026), one describe per seam.
 * Source guards, house pattern: every one of these builds and typechecks
 * whatever the markup/CSS says, so the source itself is the thing under test.
 * Each defect also gets a negative control proving the pin can fail.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const match = source.match(new RegExp(`(?:^|\\n)[ \\t]*${escaped}[^{]*\\{([^}]*)\\}`))
    assert.ok(match, `${selector} rule exists`)
    return match![1]
}

describe('M6-1 review author meta carries its flex-gap class (FIXES M15, SCR-04)', () => {
    const siteReviews = read('../components/SiteReviews.astro')
    const primitives = read('../styles/components/primitives.css')

    const metaClassPainted = (source: string): boolean =>
        /meta\.className\s*=\s*'review-author-meta'/.test(source)

    it('assigns review-author-meta to the meta div in cardHtml', () => {
        assert.strictEqual(metaClassPainted(siteReviews), true, 'meta.className must be review-author-meta so name and @handle keep their gap')
    })

    it('the class it assigns is the primitives flex rule with the gap', () => {
        const rule = ruleBody(primitives, '.review-author-meta')
        assert.match(rule, /display:\s*flex/)
        assert.match(rule, /gap:\s*var\(--space-2\)/)
    })

    it('negative control: the pre-fix meta build (no className) fails the same check', () => {
        const fixture = "const meta = document.createElement('div');\nmeta.append(name, handle);"
        assert.strictEqual(metaClassPainted(fixture), false)
    })
})

describe('M6-2 alternatives: ring does not repeat the heading name; derived said once (FIXES M16, SCR-04/05)', () => {
    const graph = read('../components/AlternativesGraph.astro')
    const page = read('../pages/alternatives/[slug].astro')
    const ring = read('../components/ScoreRing.astro')

    const ringRepeatsName = (source: string): boolean => /label=\{row\.site\.name\}/.test(source)

    it('the ring label is WhyKnot score, never the row name the heading already says', () => {
        assert.strictEqual(ringRepeatsName(graph), false, 'heading name + ring label repeated the name (Pixelforge 76 PIXELFORGE)')
        assert.match(graph, /label="WhyKnot score"/)
    })

    it('ScoreRing shared label semantics are untouched (label prop still renders when given)', () => {
        assert.match(ring, /\{label && <span class="ring-label">\{label\}<\/span>\}/)
    })

    it('the panel hint still defaults on for the profile block, and can be turned off', () => {
        assert.match(graph, /showHint\s*=\s*true/, 'profile keeps its panel hint by default')
        assert.ok(graph.includes('Sites in the library closest to'), 'the hint copy itself is unchanged for the profile')
    })

    it('the alternatives page says the derived explanation once, in the method note', () => {
        const importEnd = page.indexOf("from '../../lib/alternatives-page';")
        assert.ok(importEnd > 0, 'page imports from alternatives-page')
        const body = page.slice(importEnd)
        assert.strictEqual((body.match(/ALTERNATIVES_METHOD_NOTE/g) ?? []).length, 1, 'method note renders exactly once, at the bottom')
        assert.strictEqual((body.match(/ALTERNATIVES_DERIVED_LABEL/g) ?? []).length, 0, 'the derived-label duplicate paragraph is gone')
        assert.strictEqual((page.match(/Not curated/g) ?? []).length, 0, 'no not-curated sentence remains in the page source')
        assert.match(page, /showHint=\{false\}/, 'the panel-header restatement is suppressed on this page')
    })

    it('the lede no longer restates it either, while the meta description keeps the pinned wording', () => {
        const header = page.slice(page.indexOf('<SectionHeader'), page.indexOf('/>', page.indexOf('<SectionHeader')))
        assert.strictEqual(/description=/.test(header), false, 'SectionHeader lede must not repeat the derived explanation')
        assert.match(page, /description=\{description\}/, 'Layout meta description still carries the pinned description')
    })

    it('negative control: the pre-fix ring line fails the same check', () => {
        const fixture = '<ScoreRing score={row.site.score} label={row.site.name} size="sm" />'
        assert.strictEqual(ringRepeatsName(fixture), true)
    })
})
