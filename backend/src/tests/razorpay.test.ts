import { afterEach, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
    getPaymentsPublicConfig,
    getRazorpay,
    getSubscriptionPlanId,
    isPaymentsConfigured,
    PLANS,
    resetRazorpayForTests
} from '../utils/razorpay'

const ENV_KEYS = [
    'MONGODB_URI',
    'MONGODB_DB',
    'ADMIN_PASSWORD_HASH',
    'ADMIN_JWT_SECRET',
    'RAZORPAY_KEY_ID',
    'RAZORPAY_KEY_SECRET',
    'RAZORPAY_WEBHOOK_SECRET',
    'RAZORPAY_CURRENCY',
    'RAZORPAY_PLAN_PRO_ID',
    'RAZORPAY_PLAN_TEAM_ID'
] as const

const TEST_BCRYPT_HASH = '$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234'
const TEST_JWT_SECRET = 'test-admin-jwt-secret-at-least-32-chars-long'

let envSnapshot: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {}

beforeEach(() => {
    envSnapshot = {}
    for (const key of ENV_KEYS) {
        envSnapshot[key] = process.env[key]
    }
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/test'
    process.env.MONGODB_DB = 'whyknot_test'
    process.env.ADMIN_PASSWORD_HASH = TEST_BCRYPT_HASH
    process.env.ADMIN_JWT_SECRET = TEST_JWT_SECRET
    delete process.env.RAZORPAY_KEY_ID
    delete process.env.RAZORPAY_KEY_SECRET
    delete process.env.RAZORPAY_WEBHOOK_SECRET
    delete process.env.RAZORPAY_CURRENCY
    delete process.env.RAZORPAY_PLAN_PRO_ID
    delete process.env.RAZORPAY_PLAN_TEAM_ID
    resetRazorpayForTests()
})

afterEach(() => {
    resetRazorpayForTests()
    for (const key of ENV_KEYS) {
        const previous = envSnapshot[key]
        if (previous === undefined) {
            delete process.env[key]
        } else {
            process.env[key] = previous
        }
    }
})

describe('razorpay runtime helpers', () => {
    describe('isPaymentsConfigured', () => {
        it('returns false when both key id and key secret are missing', () => {
            assert.equal(isPaymentsConfigured(), false)
        })

        it('returns false when only RAZORPAY_KEY_ID is set', () => {
            process.env.RAZORPAY_KEY_ID = 'rzp_test_only_id'
            assert.equal(isPaymentsConfigured(), false)
        })

        it('returns false when only RAZORPAY_KEY_SECRET is set', () => {
            process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_only'
            assert.equal(isPaymentsConfigured(), false)
        })

        it('returns true when both RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are set', () => {
            process.env.RAZORPAY_KEY_ID = 'rzp_test_123'
            process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_456'
            assert.equal(isPaymentsConfigured(), true)
        })
    })

    describe('getPaymentsPublicConfig', () => {
        it('returns unconfigured defaults when payment env vars are absent', () => {
            const config = getPaymentsPublicConfig()
            assert.deepEqual(config, {
                configured: false,
                keyId: '',
                currency: 'INR',
                plans: {
                    verified: { amountPaise: PLANS.verified.amountPaise, currency: 'INR' },
                    pro: { planIdConfigured: false },
                    team: { planIdConfigured: false }
                }
            })
        })

        it('returns configured public values and never exposes secrets', () => {
            process.env.RAZORPAY_KEY_ID = 'rzp_test_public_id'
            process.env.RAZORPAY_KEY_SECRET = 'rzp_super_secret_do_not_leak'
            process.env.RAZORPAY_WEBHOOK_SECRET = 'whsec_super_secret_do_not_leak'
            process.env.RAZORPAY_CURRENCY = 'USD'
            process.env.RAZORPAY_PLAN_PRO_ID = 'plan_pro_123'
            process.env.RAZORPAY_PLAN_TEAM_ID = 'plan_team_456'

            const config = getPaymentsPublicConfig()
            assert.deepEqual(config, {
                configured: true,
                keyId: 'rzp_test_public_id',
                currency: 'USD',
                plans: {
                    verified: { amountPaise: PLANS.verified.amountPaise, currency: 'USD' },
                    pro: { planIdConfigured: true },
                    team: { planIdConfigured: true }
                }
            })

            const serialized = JSON.stringify(config)
            assert.equal(serialized.includes('rzp_super_secret_do_not_leak'), false)
            assert.equal(serialized.includes('whsec_super_secret_do_not_leak'), false)
            assert.equal('keySecret' in config, false)
            assert.equal('webhookSecret' in config, false)
        })
    })

    describe('getRazorpay', () => {
        it('throws when keys are missing', () => {
            assert.throws(
                () => getRazorpay(),
                { message: 'Payments not configured (RAZORPAY_KEY_ID/SECRET missing)' }
            )

            process.env.RAZORPAY_KEY_ID = 'rzp_test_only'
            assert.throws(
                () => getRazorpay(),
                { message: 'Payments not configured (RAZORPAY_KEY_ID/SECRET missing)' }
            )
        })

        it('creates and reuses a singleton instance until resetRazorpayForTests is called', () => {
            process.env.RAZORPAY_KEY_ID = 'rzp_test_singleton'
            process.env.RAZORPAY_KEY_SECRET = 'rzp_secret_singleton'

            const first = getRazorpay()
            const second = getRazorpay()
            assert.ok(first)
            assert.equal(first, second)

            resetRazorpayForTests()
            const afterReset = getRazorpay()
            assert.ok(afterReset)
            assert.notEqual(afterReset, first)
        })
    })

    describe('getSubscriptionPlanId', () => {
        it('returns null when plan IDs are not configured', () => {
            assert.equal(getSubscriptionPlanId('pro'), null)
            assert.equal(getSubscriptionPlanId('team'), null)
        })

        it('returns configured plan IDs for pro and team', () => {
            process.env.RAZORPAY_PLAN_PRO_ID = 'plan_pro_abc'
            process.env.RAZORPAY_PLAN_TEAM_ID = 'plan_team_xyz'

            assert.equal(getSubscriptionPlanId('pro'), 'plan_pro_abc')
            assert.equal(getSubscriptionPlanId('team'), 'plan_team_xyz')
        })
    })
})
