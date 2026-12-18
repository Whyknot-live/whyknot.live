/**
 * Guards column text inputs against flex-basis: 0% collapse.
 *
 * `flex: 1` expands to `flex: 1 1 0%`. In a column flex container (`.form-group`
 * or `.newsletter-form` at `<= 768px`), `flex-basis: 0%` overrides
 * `height: var(--input-height)` and collapses text inputs to ~20px.
 *
 * Read from the real stylesheets with comments stripped, so prose can never
 * satisfy an assertion on its own.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const formsCss = readFileSync(new URL('../styles/components/forms.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')

const tokensCss = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')

describe('.newsletter-input flex sizing', () => {
    it('uses flex: 1 1 auto and min-width: 0 instead of bare flex: 1', () => {
        const match = formsCss.match(/^\.newsletter-input\s*\{([^}]*)\}/m)
        assert.ok(match, 'forms.css must define .newsletter-input')
        const body = match[1]
        assert.doesNotMatch(body, /\bflex\s*:\s*1\s*;/, '.newsletter-input must not set bare flex: 1')
        assert.match(body, /\bflex\s*:\s*1\s+1\s+auto\s*;/, '.newsletter-input must set flex: 1 1 auto')
        assert.match(body, /\bmin-width\s*:\s*0\s*;/, '.newsletter-input must set min-width: 0')
    })

    it('resets to flex: 0 0 auto and width: 100% inside @media (max-width: 768px)', () => {
        const mediaMatch = formsCss.match(/@media\s*\(\s*max-width\s*:\s*768px\s*\)\s*\{([\s\S]*?)\n\}/)
        assert.ok(mediaMatch, 'forms.css must have @media (max-width: 768px)')
        const mediaBody = mediaMatch[1]
        const inputMatch = mediaBody.match(/\.newsletter-form\s+\.newsletter-input\s*\{([^}]*)\}/)
        assert.ok(inputMatch, '@media (max-width: 768px) must define .newsletter-form .newsletter-input')
        const body = inputMatch[1]
        assert.match(body, /\bflex\s*:\s*0\s+0\s+auto\s*;/, '.newsletter-form .newsletter-input must set flex: 0 0 auto')
        assert.match(body, /\bwidth\s*:\s*100%\s*;/, '.newsletter-form .newsletter-input must set width: 100%')
    })
})

describe('.form-input column-safe flex basis', () => {
    it('sets flex: 0 0 auto on .form-input, .form-textarea, .form-select in forms.css', () => {
        const match = formsCss.match(/^\.form-input\s*,\s*\.form-textarea\s*,\s*\.form-select\s*\{([^}]*)\}/m)
        assert.ok(match, 'forms.css must define .form-input, .form-textarea, .form-select')
        assert.match(
            match[1],
            /\bflex\s*:\s*0\s+0\s+auto\s*;/,
            '.form-input, .form-textarea, .form-select must set flex: 0 0 auto',
        )
    })

    it('does not leak bare flex: 1 on .form-input in tokens.css', () => {
        const blocks = [...tokensCss.matchAll(/^\.form-input\s*\{([^}]*)\}/gm)].map((m) => m[1])
        assert.ok(blocks.length > 0, 'tokens.css must define .form-input')
        for (const block of blocks) {
            assert.doesNotMatch(
                block,
                /\bflex\s*:\s*1\s*;/,
                'legacy .form-input in tokens.css must not set bare flex: 1',
            )
        }
    })
})
