import { describe, it } from 'node:test'
import assert from 'node:assert'
import { isStale, policyUpdatedLabel, POLICY_UPDATED } from './policy-date'
import { readSource } from './guard-helpers'

describe('one date for the policy pages', () => {
    it('is stale only when a change is newer', () => {
        assert.strictEqual(isStale('2026-12-24', '2026-12-25'), true)
        assert.strictEqual(isStale('2026-12-24', '2026-12-24'), false)
        assert.strictEqual(isStale('2027-01-02', '2026-12-31'), false)
    })

    it('is read by all three pages, none of which types its own', () => {
        assert.match(POLICY_UPDATED, /^\d{4}-\d{2}-\d{2}$/)
        assert.match(policyUpdatedLabel, /^[A-Z][a-z]+ \d{1,2}, \d{4}$/)
        for (const page of ['privacy-policy', 'cookie-policy', 'terms-of-service']) {
            const source = readSource(import.meta.url, `../pages/${page}.astro`)
            assert.match(source, /const lastUpdated = policyUpdatedLabel;/, page)
        }
    })
})
