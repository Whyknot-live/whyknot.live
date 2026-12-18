/**
 * Guards default inline link underlines (WCAG 2.2 SC 1.4.1 / G182 / C15) and
 * explicit non-prose component opt-outs.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const tokensCss = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')
const primitivesCss = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8')

interface CssRule {
    selector: string
    body: string
}

function topLevelRules(css: string): CssRule[] {
    const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const rules: CssRule[] = []
    let depth = 0
    let headerStart = 0
    let openIndex = -1
    for (let i = 0; i < source.length; i += 1) {
        const char = source[i]
        if (char === '{') {
            if (depth === 0) openIndex = i
            depth += 1
        } else if (char === '}') {
            depth -= 1
            if (depth === 0 && openIndex >= 0) {
                rules.push({
                    selector: source.slice(headerStart, openIndex).trim(),
                    body: source.slice(openIndex + 1, i),
                })
                headerStart = i + 1
                openIndex = -1
            }
        }
    }
    return rules
}

describe('default link underlines and component opt-outs', () => {
    const tokenRules = topLevelRules(tokensCss)
    const primitiveRules = topLevelRules(primitivesCss)

    it('renders default underlines with offset and 1px thickness on base anchor elements', () => {
        const baseAnchor = tokenRules.find((rule) => rule.selector === 'a')
        assert.ok(baseAnchor, 'tokens.css must define a base `a` rule')
        assert.match(baseAnchor.body, /color\s*:\s*var\(--color-link\)\s*;/)
        assert.match(baseAnchor.body, /text-decoration\s*:\s*underline\s*;/)
        assert.match(baseAnchor.body, /text-underline-offset\s*:\s*0\.18em\s*;/)
        assert.match(baseAnchor.body, /text-decoration-thickness\s*:\s*1px\s*;/)
    })

    it('strengthens underline thickness on hover and focus-visible without removing underlines', () => {
        const interactiveAnchor = tokenRules.find(
            (rule) => rule.selector.replace(/\s+/g, ' ') === 'a:hover, a:focus-visible',
        )
        assert.ok(interactiveAnchor, 'tokens.css must define `a:hover, a:focus-visible`')
        assert.match(interactiveAnchor.body, /color\s*:\s*var\(--color-link-hover\)\s*;/)
        assert.match(interactiveAnchor.body, /text-decoration-thickness\s*:\s*2px\s*;/)
        assert.doesNotMatch(interactiveAnchor.body, /text-decoration\s*:\s*none\s*;/)
    })

    it('opts out non-prose anchor components in primitives.css', () => {
        const requiredOptOuts = [
            '.site-card-link, .launch-card-link, .collection-card-link',
            'a.card-tagline',
            '.launch-comments',
            '.tab',
            '.pagination .page-link',
            '.leaderboard-row',
            '.rank-row-link',
            '.rank-item',
            '.rail-end',
            '.spot-card',
        ]
        for (const selector of requiredOptOuts) {
            const rule = primitiveRules.find((r) => r.selector.replace(/\s+/g, ' ') === selector)
            assert.ok(rule, `primitives.css must define ${selector}`)
            assert.match(
                rule.body,
                /text-decoration\s*:\s*none\s*;/,
                `${selector} must declare text-decoration: none`,
            )
        }
    })
})
