import { describe, it } from 'node:test'
import assert from 'node:assert'
import { subscribeSuccessMessage } from './newsletter-subscribe'

describe('subscribeSuccessMessage', () => {
    it('asks for the inbox only when a confirmation email left', () => {
        assert.match(subscribeSuccessMessage(true), /inbox/)
    })

    // Negative control: no mail must never read as "check your inbox", and it must not send the
    // reader back to a form that answers 409 without sending (routes/newsletter.ts:229-232).
    it('says the mail did not go, without promising a retry that sends nothing', () => {
        const copy = subscribeSuccessMessage(false)
        assert.doesNotMatch(copy, /inbox/i)
        assert.doesNotMatch(copy, /try again/i)
        assert.match(copy, /not active/i)
    })
})
