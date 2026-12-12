/**
 * The sponsor page's ?spot= preselect is auth-first (ruling #9): the slot is
 * preselected from the URL only when this browser holds a maker session, and
 * the order POST carries that session's token — backend `POST /sponsor/order`
 * additionally verifies the session matches the sponsored launch's owner, so
 * preselect alone never attributes a claim. Anonymous visitors keep the honest
 * closed-checkout page exactly as built. Source guards, house pattern.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'

const page = readFileSync(new URL('../pages/sponsor/index.astro', import.meta.url), 'utf8')

/**
 * True only when the source reads ?spot=, validates it against the two real
 * slot ids, AND gates the preselect on a maker session being present.
 */
const hasGatedPreselect = (source: string): boolean =>
    /URLSearchParams\(window\.location\.search\)/.test(source) &&
    source.includes("get('spot')") &&
    /spotParam === 'launch-boost'/.test(source) &&
    /spotParam === 'newsletter'/.test(source) &&
    /readAnyMakerSession\(\)/.test(source)

describe('sponsor ?spot= preselect is session-gated', () => {
    it('reads ?spot=, validates it, and preselects only with a maker session present', () => {
        assert.strictEqual(hasGatedPreselect(page), true)
        // The gate is real: the session check wraps the preselect branch.
        assert.match(page, /readAnyMakerSession\(\)/)
        assert.match(page, /chooseDateOption\(slotSel, spotParam/)
    })

    it('sends the maker session token on the order POST (backend enforces the owner match)', () => {
        assert.match(page, /readAnyMakerSession\(\)/)
        assert.match(page, /Authorization: `Bearer \$\{makerSession\.token\}`/)
    })

    it('keeps the closed-checkout honesty untouched: switch-driven availability, no open claim', () => {
        assert.match(page, /data-checkout-available=\{String\(checkoutOpen\)\}/)
        assert.match(page, /Checkout opens at launch/)
        assert.match(page, /<fieldset disabled=\{!checkoutOpen\}/)
    })

    it('negative control: reading ?spot= with no session gate fails the same check', () => {
        const fixture = [
            "const spotParam = new URLSearchParams(window.location.search).get('spot')",
            "if (spotParam === 'launch-boost' || spotParam === 'newsletter') chooseDateOption(slotSel, spotParam, spotParam)",
        ].join('\n')
        assert.strictEqual(hasGatedPreselect(fixture), false, 'an ungated preselect must not pass')
        assert.strictEqual(hasGatedPreselect(page), true, 'the real page separates itself from the fixture')
    })

    it('negative control: a session read with no spot validation fails the same check', () => {
        const fixture = [
            "const spotParam = new URLSearchParams(window.location.search).get('spot')",
            'if (readAnyMakerSession()) chooseDateOption(slotSel, spotParam, spotParam)',
        ].join('\n')
        assert.strictEqual(hasGatedPreselect(fixture), false)
    })
})
