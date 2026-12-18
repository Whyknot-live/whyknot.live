/**
 * Guards the shared .card surface's corner radius (5 Dec 2026).
 *
 * DESIGN.md:71 sets the radius scale: xs 2px, sm 4px, md 6px, lg 12px, xl 16px,
 * full 999px. The card is a large surface, so it may only take lg (12px) or xl
 * (16px). tokens.css had drifted to `clamp(1.2rem, 3vw, 2.2rem)`, which resolves
 * to 19-35px: fatter corners than the design system allows.
 *
 * These read the real tokens.css (comments stripped) so a future hand-rolled
 * value cannot satisfy an assertion on its own explanatory text.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { extractCssRuleBlocks, readSource, stripCssComments } from './guard-helpers'

const source = [
    readSource(import.meta.url, '../styles/tokens.css'),
    readSource(import.meta.url, '../styles/legacy.css'),
].join('\n')

function hasValidCardRadius(cssSrc: string): boolean {
    const clean = stripCssComments(cssSrc)
    const cardBlocks = extractCssRuleBlocks(clean, /^\.card$/)
    if (cardBlocks.length === 0) return false
    const decl = cardBlocks[0].match(/border-radius\s*:\s*([^;]+);/)
    if (!decl) return false
    const value = decl[1].trim()
    const token = value.match(/^var\((--radius-(?:xs|sm|md|lg|xl|full))\)$/)?.[1]
    if (!token) return false
    const tokens = new Map<string, number>()
    for (const m of clean.matchAll(/--radius-([a-z]+)\s*:\s*([0-9.]+)px/g)) {
        tokens.set(`--radius-${m[1]}`, Number(m[2]))
    }
    const px = tokens.get(token)
    return px === 12 || px === 16
}

describe('the shared .card radius', () => {
    it('takes its radius from a --radius-* token resolving to 12px or 16px', () => {
        assert.strictEqual(hasValidCardRadius(source), true, '.card must use a 12px or 16px --radius-* token')
    })

    it('negative control: hand-rolled clamp() or out-of-range radius token fails the guard', () => {
        assert.strictEqual(
            hasValidCardRadius(':root { --radius-lg: 12px; } .card { border-radius: clamp(1.2rem, 3vw, 2.2rem); }'),
            false,
        )
        assert.strictEqual(
            hasValidCardRadius(':root { --radius-sm: 4px; } .card { border-radius: var(--radius-sm); }'),
            false,
        )
        assert.strictEqual(
            hasValidCardRadius(':root { --radius-lg: 12px; } /* .card { border-radius: var(--radius-lg); } */ .card { border-radius: 24px; }'),
            false,
        )
    })
})
