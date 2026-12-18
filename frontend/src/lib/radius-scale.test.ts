/**
 * Radii stay inside the system's own scale (DESIGN.md: xs 2, sm 4, md 6, lg 12, xl 16).
 *
 * Jay's fix list, 5 Dec 2026: the callout's clamp reached 22.4px, a size the system does
 * not own. This guard reads the stylesheet, so the callout cannot quietly drift again.
 *
 * Deliberately not a repo-wide clamp ban: `.card` still carries
 * `clamp(1.2rem, 3vw, 2.2rem)` (tokens.css), which is a visible change to every surface
 * and so waits for Jay's pick rather than being folded into this fix. It is named in
 * lane/STATUS.md instead of being silently rewritten here.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { extractCssRuleBlocks, readSource, stripCssComments } from './guard-helpers'

const tokens = readSource(import.meta.url, '../styles/legacy.css')

function radiusFor(css: string, selector: string): string | null {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const blocks = extractCssRuleBlocks(stripCssComments(css), new RegExp(`^${escaped}$`))
    for (const body of blocks) {
        const value = /border-radius:\s*([^;]+);/.exec(body)?.[1]?.trim()
        if (value) return value
    }
    return null
}

function hasCalloutRadiusInScale(css: string): boolean {
    const value = radiusFor(css, '.callout')
    if (!value) return false
    const clamp = /clamp\(\s*([\d.]+)rem\s*,\s*[\d.]+vw\s*,\s*([\d.]+)rem\s*\)/.exec(value)
    if (!clamp) return false
    const low = Number(clamp[1]) * 16
    const high = Number(clamp[2]) * 16
    return low >= 12 && high <= 16 && !/\d+\.\d{3,}rem/.test(value)
}

describe('the callout radius', () => {
    it('sits between lg 12px and xl 16px without hand-written off-scale fractions', () => {
        assert.strictEqual(hasCalloutRadiusInScale(tokens), true)
    })

    it('negative control: a clamp reaching 22.4px or fractional rem outside the scale fails the guard', () => {
        assert.strictEqual(
            hasCalloutRadiusInScale('.callout { border-radius: clamp(0.75rem, 2vw, 1.4rem); }'),
            false,
        )
        assert.strictEqual(
            hasCalloutRadiusInScale('.callout { border-radius: clamp(0.875rem, 2vw, 1rem); }'),
            false,
        )
        assert.strictEqual(
            hasCalloutRadiusInScale('/* .callout { border-radius: clamp(0.75rem, 2vw, 1rem); } */'),
            false,
        )
    })
})
