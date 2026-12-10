import { describe, it } from 'node:test'
import assert from 'node:assert'
import { resolvePaymentFailure, resolvePaymentSuccess } from './payment-result'

describe('resolvePaymentFailure', () => {
    it('shows verification pending copy when reason=verify', () => {
        const result = resolvePaymentFailure('?reason=verify')
        assert.strictEqual(result.reason, 'verify')
        assert.strictEqual(result.title, 'Verification pending.')
        assert.ok(result.description.includes('verify the payment signature'))
        assert.strictEqual(result.paymentId, undefined)
    })

    it('includes sanitized payment_id in verification support copy when present', () => {
        const result = resolvePaymentFailure('?reason=verify&payment_id=pay_Q123abc_45')
        assert.strictEqual(result.reason, 'verify')
        assert.strictEqual(result.paymentId, 'pay_Q123abc_45')
        assert.ok(result.description.includes('pay_Q123abc_45'))
    })

    it('ignores unsafe payment_id values containing markup or whitespace', () => {
        const result = resolvePaymentFailure('?reason=verify&payment_id=%3Cscript%3Ealert(1)%3C/script%3E')
        assert.strictEqual(result.reason, 'verify')
        assert.strictEqual(result.paymentId, undefined)
        assert.ok(!result.description.includes('<script>'))
    })

    it('shows cancelled checkout copy when reason=cancelled or missing', () => {
        const cancelled = resolvePaymentFailure('?reason=cancelled')
        assert.strictEqual(cancelled.reason, 'cancelled')
        assert.strictEqual(cancelled.title, 'No charge made.')
        assert.ok(cancelled.description.includes('No charge was made'))

        const empty = resolvePaymentFailure('')
        assert.strictEqual(empty.reason, 'cancelled')
        assert.strictEqual(empty.title, 'No charge made.')
    })

    it('falls back to cancelled copy for unknown reason values', () => {
        const result = resolvePaymentFailure('?reason=something-else')
        assert.strictEqual(result.reason, 'cancelled')
        assert.strictEqual(result.title, 'No charge made.')
    })
})

describe('resolvePaymentSuccess', () => {
    it('resolves all four allowlisted plans with proper labels', () => {
        const cases: Array<[string, string]> = [
            ['verified', 'Verified'],
            ['pro', 'Pro'],
            ['team', 'Team'],
            ['sponsor', 'Sponsor'],
        ]
        for (const [param, label] of cases) {
            const result = resolvePaymentSuccess(`?plan=${param}`)
            assert.strictEqual(result.plan, param)
            assert.strictEqual(result.planLabel, label)
            assert.ok(result.description.startsWith(`Plan: ${label}. `))
        }
    })

    it('matches allowlisted plans case-insensitively', () => {
        const result = resolvePaymentSuccess('?plan=PRO')
        assert.strictEqual(result.plan, 'pro')
        assert.strictEqual(result.planLabel, 'Pro')
        assert.ok(result.description.startsWith('Plan: Pro. '))
    })

    it('omits the plan prefix for unknown, empty, or XSS plan parameters', () => {
        for (const search of ['', '?plan=enterprise', '?plan=%3Cimg%20src=x%20onerror=alert(1)%3E']) {
            const result = resolvePaymentSuccess(search)
            assert.strictEqual(result.plan, undefined)
            assert.strictEqual(result.planLabel, undefined)
            assert.ok(!result.description.startsWith('Plan:'))
            assert.ok(result.description.includes('Receipt sent by email'))
            assert.ok(!result.description.includes('<img'))
        }
    })
})
