import { describe, it } from 'node:test'
import assert from 'node:assert'
import { isStale, policyUpdatedLabel, POLICY_UPDATED } from './policy-date'

describe('one date for the policy pages', () => {
    it('is stale only when a change is newer', () => {
        assert.strictEqual(isStale('2026-12-24', '2026-12-25'), true)
        assert.strictEqual(isStale('2026-12-24', '2026-12-24'), false)
        assert.strictEqual(isStale('2027-01-02', '2026-12-31'), false)
    })

    it('prints one date derived from the release day, not a retyped label', () => {
        assert.match(POLICY_UPDATED, /^\d{4}-\d{2}-\d{2}$/)
        // The label the policy pages print is derived from the one constant, not
        // typed beside it: it renders exactly the day POLICY_UPDATED names, US
        // style, in UTC. A hand-typed label drifts the moment the day moves.
        const expected = new Date(`${POLICY_UPDATED}T00:00:00Z`).toLocaleDateString('en-US', {
            month: 'long',
            day: 'numeric',
            year: 'numeric',
            timeZone: 'UTC',
        })
        assert.strictEqual(policyUpdatedLabel, expected)
    })
})
