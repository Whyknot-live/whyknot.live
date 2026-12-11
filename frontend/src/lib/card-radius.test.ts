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
import { readFileSync } from 'node:fs'

const tokensSource = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
const source = readFileSync(new URL('../styles/legacy.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')

// The base `.card {` rule only. `.card:hover`, `.card::before` and
// `.card[data-tone=…]` all carry something between the class and `{`.
function cardBlock(): string {
    const match = source.match(/\.card\s*\{([^}]*)\}/)
    assert.ok(match, 'legacy.css must define a base .card rule')
    return match[1]
}

function radiusDeclaration(): string {
    const decl = cardBlock().match(/border-radius\s*:\s*([^;]+);/)
    assert.ok(decl, '.card must declare border-radius')
    return decl[1].trim()
}

function radiusTokens(): Map<string, number> {
    const tokens = new Map<string, number>()
    for (const m of tokensSource.matchAll(/--radius-([a-z]+)\s*:\s*([0-9.]+)px/g)) {
        tokens.set(`--radius-${m[1]}`, Number(m[2]))
    }
    return tokens
}

describe('the shared .card radius', () => {
    it('takes its radius from a --radius-* design token, not a hand-rolled value', () => {
        assert.match(
            radiusDeclaration(),
            /^var\(--radius-(xs|sm|md|lg|xl|full)\)$/,
            `.card must use a --radius-* token; found "${radiusDeclaration()}"`,
        )
    })

    it('resolves inside the 12-16px range DESIGN.md:71 allows for a large surface', () => {
        const token = radiusDeclaration().match(/^var\((--radius-[a-z]+)\)$/)?.[1]
        assert.ok(token, 'border-radius must be a single --radius-* token')
        const tokens = radiusTokens()
        assert.ok(tokens.has(token), `${token} must be defined in tokens.css`)
        const px = tokens.get(token)
        assert.ok(
            px === 12 || px === 16,
            `.card radius ${token} resolves to ${px}px; DESIGN.md:71 allows lg 12px or xl 16px`,
        )
    })
})
