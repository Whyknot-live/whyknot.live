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
