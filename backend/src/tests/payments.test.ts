import { describe, it } from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import { Hono } from 'hono'
import {
    processVerify,
    processWebhook,
    verifyOrderSignature,
    verifySubscriptionSignature,
    verifyWebhookSignature,
    type PaymentOrderDoc,
    type SubscriptionDoc,
    type VerifyEffects,
    type WebhookEffects
} from '../routes/payments'
import { PLANS } from '../utils/razorpay'

describe('Razorpay signatures', () => {
    it('verifies a valid order signature', () => {
        const secret = 'test_secret_123'
        const orderId = 'order_ABC123'
        const paymentId = 'pay_XYZ789'
        const sig = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex')
        assert.strictEqual(verifyOrderSignature(orderId, paymentId, sig, secret), true)
    })

    it('rejects a tampered order signature', () => {
        assert.strictEqual(verifyOrderSignature('order_A', 'pay_B', 'deadbeef', 'test_secret_123'), false)
    })

    it('verifies a valid webhook signature', () => {
        const secret = 'whsec_test'
        const raw = JSON.stringify({ event: 'payment.captured' })
        const sig = crypto.createHmac('sha256', secret).update(raw).digest('hex')
        assert.strictEqual(verifyWebhookSignature(raw, sig, secret), true)
    })

    it('rejects a wrong webhook signature', () => {
        assert.strictEqual(verifyWebhookSignature('{"a":1}', 'wrong', 'whsec_test'), false)
    })
})

// ---------- Sponsor slot paid flip, driven by the webhook (P1 exit: fill + revenue) ----------

const WEBHOOK_SECRET = 'whsec_test'

const capturedRaw = JSON.stringify({
    event: 'payment.captured',
    payload: {
        payment: {
            entity: {
                id: 'pay_SPOON1',
                order_id: 'spon_ORDER1',
                email: 'maker@example.com',
                amount: 250000,
                currency: 'INR',
                notes: { email: 'maker@example.com', slot: 'launch-boost' }
            }
        }
    }
})
const capturedSig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(capturedRaw).digest('hex')

type Recorded = {
    connects: number
    record: unknown[]
    grant: unknown[]
    flip: unknown[]
    deleted: string[]
    warn: string[]
}

// Fake side effects. recordPaymentEvent dedupes by event id, exactly like the
// real payment_events unique key, so redelivery tests behave like production.
// deletePaymentEvent clears that same key, mirroring utils/entitlements.ts.
function makeEffects(seen: Set<string> = new Set()): { effects: WebhookEffects; calls: Recorded } {
    const calls: Recorded = { connects: 0, record: [], grant: [], flip: [], deleted: [], warn: [] }
    const effects: WebhookEffects = {
        connectDb: async () => {
            calls.connects += 1
        },
        recordPaymentEvent: async (input) => {
            calls.record.push(input)
            const key = input.eventId ?? 'no-key'
            if (seen.has(key)) return false
            seen.add(key)
            return true
        },
        grantEntitlement: async (input) => {
            calls.grant.push(input)
        },
        markSlotOrderPaid: async (input) => {
            calls.flip.push(input)
            return true
        },
        deletePaymentEvent: async (key) => {
            calls.deleted.push(key)
            seen.delete(key)
        },
        logWarn: (message) => {
            calls.warn.push(message)
        }
    }
    return { effects, calls }
}

describe('webhook sponsor slot paid flip', () => {
    it('flips exactly once on a valid captured webhook', async () => {
        const { effects, calls } = makeEffects()
        const res = await processWebhook({
            rawBody: capturedRaw,
            signature: capturedSig,
            eventId: 'evt_cap_1',
            secret: WEBHOOK_SECRET,
            effects
        })
        assert.strictEqual(res.status, 200)
        assert.deepStrictEqual(res.body, { ok: true })
        assert.strictEqual(calls.flip.length, 1)
        assert.deepStrictEqual(calls.flip[0], {
            orderId: 'spon_ORDER1',
            amount: 250000,
            currency: 'INR'
        })
        // Entitlement flow keeps working alongside (no behaviour lost).
        assert.strictEqual(calls.grant.length, 1)
        assert.strictEqual(calls.connects, 1)
    })

    it('never flips on an invalid signature (negative control)', async () => {
        const { effects, calls } = makeEffects()
        const res = await processWebhook({
            rawBody: capturedRaw,
            signature: 'deadbeef',
            eventId: 'evt_cap_1',
            secret: WEBHOOK_SECRET,
            effects
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'invalid_signature' })
        assert.strictEqual(calls.flip.length, 0)
        assert.strictEqual(calls.record.length, 0)
        assert.strictEqual(calls.grant.length, 0)
        assert.strictEqual(calls.connects, 0)
    })

    it('does not flip twice when Razorpay redelivers the same event', async () => {
        const seen = new Set<string>()
        const first = makeEffects(seen)
        const res1 = await processWebhook({
            rawBody: capturedRaw,
            signature: capturedSig,
            eventId: 'evt_cap_42',
            secret: WEBHOOK_SECRET,
            effects: first.effects
        })
        assert.strictEqual(res1.status, 200)
        const second = makeEffects(seen)
        const res2 = await processWebhook({
            rawBody: capturedRaw,
            signature: capturedSig,
            eventId: 'evt_cap_42',
            secret: WEBHOOK_SECRET,
            effects: second.effects
        })
        assert.strictEqual(res2.status, 200)
        assert.deepStrictEqual(res2.body, { ok: true, deduped: true })
        assert.strictEqual(first.calls.flip.length, 1)
        assert.strictEqual(second.calls.flip.length, 0)
    })

    it('stays log-only on payment.authorized — never flips before capture', async () => {
        const authorizedRaw = JSON.stringify({
            event: 'payment.authorized',
            payload: { payment: { entity: { id: 'pay_A', order_id: 'spon_ORDER1', email: 'a@b.co' } } }
        })
        const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(authorizedRaw).digest('hex')
        const { effects, calls } = makeEffects()
        const res = await processWebhook({
            rawBody: authorizedRaw,
            signature: sig,
            eventId: 'evt_auth_1',
            secret: WEBHOOK_SECRET,
            effects
        })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(calls.record.length, 1)
        assert.strictEqual(calls.grant.length, 0)
        assert.strictEqual(calls.flip.length, 0)
    })

    it('rejects non-JSON bodies even with a valid signature (negative control)', async () => {
        const raw = 'not-json'
        const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex')
        const { effects, calls } = makeEffects()
        const res = await processWebhook({
            rawBody: raw,
            signature: sig,
            eventId: 'evt_bad_json',
            secret: WEBHOOK_SECRET,
            effects
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'invalid_json' })
        assert.strictEqual(calls.flip.length, 0)
    })
})

// ---------- Fail closed: no RAZORPAY_WEBHOOK_SECRET outside development ----------

describe('webhook refuses unsigned bodies without a configured secret', () => {
    it('refuses an unsigned webhook in a non-development context (negative control)', async () => {
        const { effects, calls } = makeEffects()
        const res = await processWebhook({
            rawBody: capturedRaw,
            signature: '',
            eventId: 'evt_nosec_1',
            secret: '',
            allowUnsigned: false,
            effects
        })
        assert.strictEqual(res.status, 503)
        assert.deepStrictEqual(res.body, { error: 'webhook_not_configured' })
        // Nothing ran: no DB connect, no dedupe key, no grant, no flip.
        assert.strictEqual(calls.connects, 0)
        assert.strictEqual(calls.record.length, 0)
        assert.strictEqual(calls.grant.length, 0)
        assert.strictEqual(calls.flip.length, 0)
        // The warn names the missing env var (no secret values exist to leak).
        assert.ok(calls.warn.some((w) => w.includes('RAZORPAY_WEBHOOK_SECRET')))
    })

    it('keeps the unsigned bypass in development (control)', async () => {
        const { effects, calls } = makeEffects()
        const res = await processWebhook({
            rawBody: capturedRaw,
            signature: '',
            eventId: 'evt_dev_bypass',
            secret: '',
            allowUnsigned: true,
            effects
        })
        assert.strictEqual(res.status, 200)
        assert.deepStrictEqual(res.body, { ok: true })
        assert.strictEqual(calls.flip.length, 1)
        assert.ok(calls.warn.some((w) => w.includes('dev only')))
    })
})

// ---------- Dedupe durability: a failed side effect must be redeliverable ----------

describe('webhook dedupe key is removed when a side effect fails', () => {
    it('clears the key on failure so the retry reprocesses the flip', async () => {
        const seen = new Set<string>()
        const first = makeEffects(seen)
        let flipFails = true
        first.effects.markSlotOrderPaid = async (input) => {
            if (flipFails) throw new Error('flaky effect')
            first.calls.flip.push(input)
            return true
        }
        await assert.rejects(
            processWebhook({
                rawBody: capturedRaw,
                signature: capturedSig,
                eventId: 'evt_cap_fail',
                secret: WEBHOOK_SECRET,
                effects: first.effects
            }),
            /flaky effect/
        )
        // The key was committed, the flip did not run, and the key is now gone.
        assert.strictEqual(first.calls.record.length, 1)
        assert.strictEqual(first.calls.flip.length, 0)
        assert.deepStrictEqual(first.calls.deleted, ['evt_cap_fail'])

        // Razorpay redelivers the same event id: dedupe no longer swallows it.
        flipFails = false
        const second = makeEffects(seen)
        const res = await processWebhook({
            rawBody: capturedRaw,
            signature: capturedSig,
            eventId: 'evt_cap_fail',
            secret: WEBHOOK_SECRET,
            effects: second.effects
        })
        assert.strictEqual(res.status, 200)
        assert.deepStrictEqual(res.body, { ok: true })
        assert.strictEqual(second.calls.flip.length, 1)
        // Entitlement grant replays too — safe because grantEntitlement upserts.
        assert.strictEqual(second.calls.grant.length, 1)
    })
})

// ---------- Payment verification: bind verified payments to server-side records ----------

const KEY_SECRET = 'rzp_test_secret_456'
const PRO_PLAN_ID = 'plan_pro_123'
const TEAM_PLAN_ID = 'plan_team_456'

function signOrder(orderId: string, paymentId: string, secret = KEY_SECRET): string {
    return crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex')
}

function signSubscription(paymentId: string, subscriptionId: string, secret = KEY_SECRET): string {
    return crypto.createHmac('sha256', secret).update(`${paymentId}|${subscriptionId}`).digest('hex')
}

type VerifyRecorded = {
    connects: number
    orderLookups: string[]
    rzpOrderFetches: string[]
    subLookups: string[]
    rzpSubFetches: string[]
    record: unknown[]
    grant: Array<{
        email: string
        tier: 'verified' | 'pro' | 'team'
        razorpayPaymentId?: string
        razorpayOrderId?: string
        razorpaySubscriptionId?: string
    }>
    warn: string[]
    error: string[]
}

function makeVerifyEffects(opts?: {
    paymentOrders?: Map<string, PaymentOrderDoc>
    rzpOrders?: Map<string, { amount?: number; currency?: string }>
    subscriptions?: Map<string, SubscriptionDoc>
    rzpSubscriptions?: Map<string, { plan_id?: string }>
    entitlements?: Map<string, { tier: 'verified' | 'pro' | 'team'; status: string }>
}): { effects: VerifyEffects; calls: VerifyRecorded } {
    const paymentOrders = opts?.paymentOrders ?? new Map<string, PaymentOrderDoc>()
    const rzpOrders = opts?.rzpOrders ?? new Map<string, { amount?: number; currency?: string }>()
    const subscriptions = opts?.subscriptions ?? new Map<string, SubscriptionDoc>()
    const rzpSubscriptions = opts?.rzpSubscriptions ?? new Map<string, { plan_id?: string }>()
    const entitlements = opts?.entitlements ?? new Map<string, { tier: 'verified' | 'pro' | 'team'; status: string }>()
    const seen = new Set<string>()
    const calls: VerifyRecorded = {
        connects: 0,
        orderLookups: [],
        rzpOrderFetches: [],
        subLookups: [],
        rzpSubFetches: [],
        record: [],
        grant: [],
        warn: [],
        error: []
    }
    const effects: VerifyEffects = {
        connectDb: async () => {
            calls.connects += 1
        },
        findPaymentOrder: async (orderId) => {
            calls.orderLookups.push(orderId)
            return paymentOrders.get(orderId) ?? null
        },
        fetchRazorpayOrder: async (orderId) => {
            calls.rzpOrderFetches.push(orderId)
            return rzpOrders.get(orderId) ?? null
        },
        findSubscription: async (subscriptionId) => {
            calls.subLookups.push(subscriptionId)
            return subscriptions.get(subscriptionId) ?? null
        },
        fetchRazorpaySubscription: async (subscriptionId) => {
            calls.rzpSubFetches.push(subscriptionId)
            return rzpSubscriptions.get(subscriptionId) ?? null
        },
        recordPaymentEvent: async (input) => {
            calls.record.push(input)
            const key = `${input.type}:${input.paymentId ?? input.orderId ?? input.subscriptionId ?? ''}`
            if (seen.has(key)) return false
            seen.add(key)
            return true
        },
        grantEntitlement: async (input) => {
            calls.grant.push(input)
            entitlements.set(input.email.toLowerCase(), { tier: input.tier, status: 'active' })
        },
        logWarn: (message) => {
            calls.warn.push(message)
        },
        logError: (message) => {
            calls.error.push(message)
        }
    }
    return { effects, calls }
}

describe('POST /api/payments/verify server-side binding', () => {
    it('verifies a valid subscription signature and rejects a tampered one', () => {
        const sig = signSubscription('pay_sub_1', 'sub_1')
        assert.strictEqual(verifySubscriptionSignature('pay_sub_1', 'sub_1', sig, KEY_SECRET), true)
        assert.strictEqual(verifySubscriptionSignature('pay_sub_1', 'sub_1', 'deadbeef', KEY_SECRET), false)
    })

    it('rejects requests missing both razorpay_order_id and razorpay_subscription_id', async () => {
        const { effects, calls } = makeVerifyEffects()
        const res = await processVerify({
            body: {
                email: 'buyer@example.com',
                plan: 'verified',
                razorpay_payment_id: 'pay_1',
                razorpay_signature: 'sig_1'
            },
            secret: KEY_SECRET,
            currency: 'INR',
            proPlanId: PRO_PLAN_ID,
            teamPlanId: TEAM_PLAN_ID,
            effects
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'invalid_request' })
        assert.strictEqual(calls.connects, 0)
        assert.strictEqual(calls.grant.length, 0)
    })

    it('rejects requests supplying both razorpay_order_id and razorpay_subscription_id', async () => {
        const { effects, calls } = makeVerifyEffects()
        const res = await processVerify({
            body: {
                email: 'buyer@example.com',
                plan: 'verified',
                razorpay_order_id: 'order_1',
                razorpay_subscription_id: 'sub_1',
                razorpay_payment_id: 'pay_1',
                razorpay_signature: signOrder('order_1', 'pay_1')
            },
            secret: KEY_SECRET,
            currency: 'INR',
            proPlanId: PRO_PLAN_ID,
            teamPlanId: TEAM_PLAN_ID,
            effects
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'invalid_request' })
        assert.strictEqual(calls.connects, 0)
        assert.strictEqual(calls.grant.length, 0)
    })

    it('rejects a one-time verified order claiming plan: team (tier escalation)', async () => {
        const paymentOrders = new Map<string, PaymentOrderDoc>([
            ['order_test_verified', { orderId: 'order_test_verified', email: 'buyer@example.com', plan: 'verified', amount: PLANS.verified.amountPaise, currency: 'INR' }]
        ])
        const rzpOrders = new Map([
            ['order_test_verified', { amount: PLANS.verified.amountPaise, currency: 'INR' }]
        ])
        const { effects, calls } = makeVerifyEffects({ paymentOrders, rzpOrders })

        const res = await processVerify({
            body: {
                email: 'buyer@example.com',
                plan: 'team',
                razorpay_order_id: 'order_test_verified',
                razorpay_payment_id: 'pay_test_order_1',
                razorpay_signature: signOrder('order_test_verified', 'pay_test_order_1')
            },
            secret: KEY_SECRET,
            currency: 'INR',
            proPlanId: PRO_PLAN_ID,
            teamPlanId: TEAM_PLAN_ID,
            effects
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'plan_mismatch' })
        assert.deepStrictEqual(calls.orderLookups, ['order_test_verified'])
        assert.deepStrictEqual(calls.rzpOrderFetches, ['order_test_verified'])
        assert.strictEqual(calls.grant.length, 0)
    })

    it('rejects a one-time order with a mismatched email (entitlement redirection)', async () => {
        const paymentOrders = new Map<string, PaymentOrderDoc>([
            ['order_test_verified', { orderId: 'order_test_verified', email: 'buyer@example.com', plan: 'verified', amount: PLANS.verified.amountPaise, currency: 'INR' }]
        ])
        const rzpOrders = new Map([
            ['order_test_verified', { amount: PLANS.verified.amountPaise, currency: 'INR' }]
        ])
        const { effects, calls } = makeVerifyEffects({ paymentOrders, rzpOrders })

        const res = await processVerify({
            body: {
                email: 'attacker@example.com',
                plan: 'verified',
                razorpay_order_id: 'order_test_verified',
                razorpay_payment_id: 'pay_test_order_2',
                razorpay_signature: signOrder('order_test_verified', 'pay_test_order_2')
            },
            secret: KEY_SECRET,
            currency: 'INR',
            proPlanId: PRO_PLAN_ID,
            teamPlanId: TEAM_PLAN_ID,
            effects
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'email_mismatch' })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('rejects a sponsor slot order ID not present in payment_orders', async () => {
        const { effects, calls } = makeVerifyEffects()
        const res = await processVerify({
            body: {
                email: 'sponsor@example.com',
                plan: 'verified',
                razorpay_order_id: 'spon_order_999',
                razorpay_payment_id: 'pay_spon_1',
                razorpay_signature: signOrder('spon_order_999', 'pay_spon_1')
            },
            secret: KEY_SECRET,
            currency: 'INR',
            proPlanId: PRO_PLAN_ID,
            teamPlanId: TEAM_PLAN_ID,
            effects
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'order_not_found' })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('rejects a one-time order when Razorpay amount or currency does not match', async () => {
        const paymentOrders = new Map<string, PaymentOrderDoc>([
            ['order_bad_amt', { orderId: 'order_bad_amt', email: 'buyer@example.com', plan: 'verified', amount: 100, currency: 'INR' }]
        ])
        const rzpOrders = new Map([
            ['order_bad_amt', { amount: 100, currency: 'INR' }]
        ])
        const { effects, calls } = makeVerifyEffects({ paymentOrders, rzpOrders })

        const res = await processVerify({
            body: {
                email: 'buyer@example.com',
                plan: 'verified',
                razorpay_order_id: 'order_bad_amt',
                razorpay_payment_id: 'pay_bad_amt',
                razorpay_signature: signOrder('order_bad_amt', 'pay_bad_amt')
            },
            secret: KEY_SECRET,
            currency: 'INR',
            proPlanId: PRO_PLAN_ID,
            teamPlanId: TEAM_PLAN_ID,
            effects
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'amount_mismatch' })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('rejects a pro subscription claiming plan: team', async () => {
        const subscriptions = new Map<string, SubscriptionDoc>([
            ['sub_pro_1', { subscriptionId: 'sub_pro_1', email: 'prouser@example.com', plan: 'pro', status: 'created' }]
        ])
        const rzpSubscriptions = new Map([
            ['sub_pro_1', { plan_id: PRO_PLAN_ID }]
        ])
        const { effects, calls } = makeVerifyEffects({ subscriptions, rzpSubscriptions })

        const res = await processVerify({
            body: {
                email: 'prouser@example.com',
                plan: 'team',
                razorpay_subscription_id: 'sub_pro_1',
                razorpay_payment_id: 'pay_sub_1',
                razorpay_signature: signSubscription('pay_sub_1', 'sub_pro_1')
            },
            secret: KEY_SECRET,
            currency: 'INR',
            proPlanId: PRO_PLAN_ID,
            teamPlanId: TEAM_PLAN_ID,
            effects
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'plan_mismatch' })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('rejects a subscription with a mismatched email', async () => {
        const subscriptions = new Map<string, SubscriptionDoc>([
            ['sub_team_1', { subscriptionId: 'sub_team_1', email: 'owner@example.com', plan: 'team', status: 'created' }]
        ])
        const rzpSubscriptions = new Map([
            ['sub_team_1', { plan_id: TEAM_PLAN_ID }]
        ])
        const { effects, calls } = makeVerifyEffects({ subscriptions, rzpSubscriptions })

        const res = await processVerify({
            body: {
                email: 'other@example.com',
                plan: 'team',
                razorpay_subscription_id: 'sub_team_1',
                razorpay_payment_id: 'pay_sub_2',
                razorpay_signature: signSubscription('pay_sub_2', 'sub_team_1')
            },
            secret: KEY_SECRET,
            currency: 'INR',
            proPlanId: PRO_PLAN_ID,
            teamPlanId: TEAM_PLAN_ID,
            effects
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'email_mismatch' })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('grants verified tier using server-side email for a valid one-time order (case-insensitive email)', async () => {
        const paymentOrders = new Map<string, PaymentOrderDoc>([
            ['order_ok_1', { orderId: 'order_ok_1', email: 'buyer@example.com', plan: 'verified', amount: PLANS.verified.amountPaise, currency: 'INR' }]
        ])
        const rzpOrders = new Map([
            ['order_ok_1', { amount: PLANS.verified.amountPaise, currency: 'INR' }]
        ])
        const { effects, calls } = makeVerifyEffects({ paymentOrders, rzpOrders })

        const res = await processVerify({
            body: {
                email: 'Buyer@Example.com',
                plan: 'verified',
                razorpay_order_id: 'order_ok_1',
                razorpay_payment_id: 'pay_ok_1',
                razorpay_signature: signOrder('order_ok_1', 'pay_ok_1')
            },
            secret: KEY_SECRET,
            currency: 'INR',
            proPlanId: PRO_PLAN_ID,
            teamPlanId: TEAM_PLAN_ID,
            effects
        })
        assert.strictEqual(res.status, 200)
        assert.deepStrictEqual(res.body, { ok: true })
        assert.strictEqual(calls.grant.length, 1)
        assert.deepStrictEqual(calls.grant[0], {
            email: 'buyer@example.com',
            tier: 'verified',
            razorpayPaymentId: 'pay_ok_1',
            razorpayOrderId: 'order_ok_1',
            razorpaySubscriptionId: undefined
        })
    })

    it('grants pro and team tiers using server-side email for valid subscriptions', async () => {
        const subscriptions = new Map<string, SubscriptionDoc>([
            ['sub_pro_ok', { subscriptionId: 'sub_pro_ok', email: 'pro@example.com', plan: 'pro', status: 'created' }],
            ['sub_team_ok', { subscriptionId: 'sub_team_ok', email: 'team@example.com', plan: 'team', status: 'created' }]
        ])
        const rzpSubscriptions = new Map([
            ['sub_pro_ok', { plan_id: PRO_PLAN_ID }],
            ['sub_team_ok', { plan_id: TEAM_PLAN_ID }]
        ])
        const { effects, calls } = makeVerifyEffects({ subscriptions, rzpSubscriptions })

        const proRes = await processVerify({
            body: {
                email: 'PRO@Example.com',
                plan: 'pro',
                razorpay_subscription_id: 'sub_pro_ok',
                razorpay_payment_id: 'pay_pro_ok',
                razorpay_signature: signSubscription('pay_pro_ok', 'sub_pro_ok')
            },
            secret: KEY_SECRET,
            currency: 'INR',
            proPlanId: PRO_PLAN_ID,
            teamPlanId: TEAM_PLAN_ID,
            effects
        })
        assert.strictEqual(proRes.status, 200)
        assert.deepStrictEqual(proRes.body, { ok: true })

        const teamRes = await processVerify({
            body: {
                email: 'team@example.com',
                plan: 'team',
                razorpay_subscription_id: 'sub_team_ok',
                razorpay_payment_id: 'pay_team_ok',
                razorpay_signature: signSubscription('pay_team_ok', 'sub_team_ok')
            },
            secret: KEY_SECRET,
            currency: 'INR',
            proPlanId: PRO_PLAN_ID,
            teamPlanId: TEAM_PLAN_ID,
            effects
        })
        assert.strictEqual(teamRes.status, 200)
        assert.deepStrictEqual(teamRes.body, { ok: true })
        assert.strictEqual(calls.grant.length, 2)
        assert.strictEqual(calls.grant[0].email, 'pro@example.com')
        assert.strictEqual(calls.grant[0].tier, 'pro')
        assert.strictEqual(calls.grant[1].email, 'team@example.com')
        assert.strictEqual(calls.grant[1].tier, 'team')
    })

    it('blocks escalation on Hono router and leaves attacker status tier: null', async () => {
        const paymentOrders = new Map<string, PaymentOrderDoc>([
            ['order_test_verified', { orderId: 'order_test_verified', email: 'victim@example.com', plan: 'verified', amount: PLANS.verified.amountPaise, currency: 'INR' }]
        ])
        const rzpOrders = new Map([
            ['order_test_verified', { amount: PLANS.verified.amountPaise, currency: 'INR' }]
        ])
        const entitlements = new Map<string, { tier: 'verified' | 'pro' | 'team'; status: string }>()
        const { effects } = makeVerifyEffects({ paymentOrders, rzpOrders, entitlements })

        const app = new Hono()
        app.post('/api/payments/verify', async (c) => {
            const body = await c.req.json().catch(() => null)
            const result = await processVerify({
                body,
                secret: KEY_SECRET,
                currency: 'INR',
                proPlanId: PRO_PLAN_ID,
                teamPlanId: TEAM_PLAN_ID,
                effects
            })
            return c.json(result.body, result.status)
        })
        app.get('/api/payments/status', (c) => {
            const email = (c.req.query('email') ?? '').toLowerCase()
            const ent = entitlements.get(email)
            if (!ent) return c.json({ tier: null, status: 'none' })
            return c.json({ tier: ent.tier, status: ent.status })
        })

        const orderSig = signOrder('order_test_verified', 'pay_test_order_1')
        const res = await app.request('/api/payments/verify', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                email: 'attacker@example.com',
                plan: 'team',
                razorpay_order_id: 'order_test_verified',
                razorpay_payment_id: 'pay_test_order_1',
                razorpay_signature: orderSig
            })
        })
        assert.strictEqual(res.status, 400)

        const statusRes = await app.request('/api/payments/status?email=attacker%40example.com')
        assert.strictEqual(statusRes.status, 200)
        assert.deepStrictEqual(await statusRes.json(), { tier: null, status: 'none' })
    })
})
