import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { subscribeSuccessMessage } from './newsletter-subscribe'

describe('subscribeSuccessMessage', () => {
    it('asks for the inbox only when a confirmation email left', () => {
        assert.match(subscribeSuccessMessage(true), /inbox/)
    })

    // Negative control: no mail must never read as "check your inbox", and it must not send the
    // reader back to a form whose first answer was not a delivery.
    it('says the mail did not go, without promising a retry that sends nothing', () => {
        const copy = subscribeSuccessMessage(false)
        assert.doesNotMatch(copy, /inbox/i)
        assert.doesNotMatch(copy, /try again/i)
        assert.match(copy, /not active/i)
    })
})

// FSA-05b: the winning display rule is waitlist.css `.form-success{display:none}`
// gated on `.show` (bundle order tokens -> forms -> waitlist). show() must add
// the class (Waitlist.astro pattern) or the note computes display:none forever
// even with hidden removed — proved by browser probe in the walk unit.
describe('subscribe notes actually paint (FSA-05b)', () => {
    const component = readFileSync(new URL('../components/NewsletterSubscribe.astro', import.meta.url), 'utf8')
    const showBody = component.slice(component.indexOf('const show ='), component.indexOf('const hide ='))
    const hideBody = component.slice(component.indexOf('const hide ='), component.indexOf('const setBusy ='))

    it('show() adds the .show class the winning CSS gate requires', () => {
        assert.match(showBody, /classList\.add\('show'\)/)
        assert.match(showBody, /hidden = false/)
    })

    it('hide() removes .show again, so hidden semantics stay intact', () => {
        assert.match(hideBody, /classList\.remove\('show'\)/)
        assert.match(hideBody, /hidden = true/)
    })

    it('negative control: the pre-fix show() (hidden flip only) fails the .show pin', () => {
        const fixture = `const show = (el, message) => { if (el) { el.textContent = message; el.hidden = false } }`
        assert.doesNotMatch(fixture, /classList\.add\('show'\)/)
    })
})

// FSA-05c: a 409 covers confirmed AND unsubscribed rows (the route cannot say
// which), so the copy must not claim the address is currently on the list.
describe('the 409 copy is honest for both rows it can mean (FSA-05c)', () => {
    const component = readFileSync(new URL('../components/NewsletterSubscribe.astro', import.meta.url), 'utf8')

    it('does not claim listed-ness, and names the rejoin path', () => {
        assert.doesNotMatch(component, /already on the list/)
        assert.match(component, /hello@whyknot\.live/)
    })
})
