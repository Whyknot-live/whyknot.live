/**
 * Admin queue visuals (judge rows J-1/J-9/J-4, 12 Dec 2026): the filter
 * <select> must fit its 0.95rem text in both themes (no half-height clip),
 * sit on a visible token surface in light as well as dark (no translucent
 * white vanishing on light), share one aligned row with the result count,
 * and Hide/Restore must be real ≥44px admin buttons (shared .control-button),
 * not browser-default boxes. Source guards over admin.css + comments.astro,
 * house pattern. The reviews page shares .filter-field/.result-count/
 * .control-button, so these pins also guard its identical benefit.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = readFileSync(new URL('./styles/admin.css', import.meta.url), 'utf8')
const commentsPage = readFileSync(new URL('./pages/comments.astro', import.meta.url), 'utf8')

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`))
    return match?.[1] ?? ''
}

const selectBody = () => ruleBody(css, /\.filter-field select/)
const countBody = () => ruleBody(css, /\.result-count/)
const buttonBody = () => ruleBody(css, /\.control-button/)

const hasSelectSizing = (body: string) =>
    /min-height:\s*3rem/.test(body) && /line-height:\s*1\.4/.test(body)

describe('J-1: the closed filter select fits its text on a visible surface', () => {
    it('pins min-height + line-height fitting the 0.95rem text', () => {
        assert.strictEqual(hasSelectSizing(selectBody()), true, 'select rule carries min-height 3rem + line-height 1.4')
    })

    it('uses token surface/border, never translucent white that vanishes on light', () => {
        assert.match(selectBody(), /background:\s*var\(--color-surface\)/)
        assert.match(selectBody(), /border:\s*1px solid var\(--color-border\)/)
        assert.doesNotMatch(selectBody(), /rgba\(255,\s*255,\s*255/, 'no white-alpha surface remains on the select')
    })

    it('negative control: the pre-fix select block fails the same sizing check', () => {
        const fixture = `.filter-field select {
  width: 100%;
  padding: 0.75rem 1rem;
  border: 1px solid rgba(255, 255, 255, 0.15);
  background: rgba(255, 255, 255, 0.06);
  appearance: none;
}`
        assert.strictEqual(hasSelectSizing(fixture), false, 'the old clipped block must not pass')
        assert.doesNotMatch(fixture, /var\(--color-surface\)/)
    })
})

describe('J-9: the filter row aligns the count with the control', () => {
    it('pins result-count line-height + bottom padding matching the select text line', () => {
        assert.match(countBody(), /line-height:\s*1\.4/)
        assert.match(countBody(), /padding-bottom:\s*1\.5rem/)
    })
})

describe('J-4: Hide/Restore are real shared admin buttons', () => {
    it('pins .control-button at a ≥44px target with a focus-visible ring', () => {
        assert.match(buttonBody(), /min-height:\s*2\.75rem/)
        assert.match(css, /\.control-button:focus-visible\s*\{/)
    })

    it('the comments queue applies .control-button to its action buttons', () => {
        assert.match(commentsPage, /button\.className = 'control-button'/)
    })
})
