import { before, describe, it } from 'node:test'
import assert from 'node:assert'
import { SELLER } from '../utils/seller'
import { EXAMPLE_SELLER } from './seller-example'
import crypto from 'node:crypto'
import { Hono } from 'hono'
import { sign } from 'hono/jwt'
import { verifyAdminToken } from '../routes/admin'
import { PaymentEventBusyError } from '../utils/entitlements'
import paymentsRouter, {
    createPaymentStatusHandler,
    createOnceIdempotent,
    ORDER_CREATE_LIMIT_PER_HOUR,
    ORDER_DEDUPE_WINDOW_MS,
    processWebhook,
    processVerifyPayment as runVerifyPayment,
    verifyOrderSignature,
    verifyWebhookSignature,
    type WebhookEffects
} from '../routes/payments'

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
                status: 'captured',
                amount_refunded: 0,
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
        findPaymentOrder: async () => null,
        findSubscription: async () => null,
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
            currency: 'INR',
            paymentId: JSON.parse(capturedRaw).payload.payment.entity.id,
            paidAt: undefined
        })
        // A slot payment is not a verified-plan order, so it buys no entitlement.
        // The bar refuses it by name rather than granting the wrong tier.
        assert.strictEqual(calls.grant.length, 0)
        assert.ok(calls.warn.some((w) => w.includes('order_not_found')))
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
        // No entitlement replays either: a slot payment never bought one.
        assert.strictEqual(second.calls.grant.length, 0)
    })
})

// ---------- The payment bar: captured, nothing refunded, matching amount and currency ----------
// Jay's 3 Dec decision on ASK row 4: grant only on a captured payment with nothing refunded and the
// matching amount and currency. These controls are ported from 311ee07 onto the live file, and each
// one fails if the gate is removed.

const storedVerified = { orderId: 'order_V1', email: 'buyer@example.com', plan: 'verified' as const, amount: 99900, currency: 'INR' }

function verifiedEvent(event: string, payment: Record<string, unknown>) {
    return JSON.stringify({
        event,
        payload: {
            payment: {
                entity: {
                    id: 'pay_V1',
                    order_id: 'order_V1',
                    email: 'buyer@example.com',
                    amount: 99900,
                    currency: 'INR',
                    status: 'captured',
                    amount_refunded: 0,
                    ...payment
                }
            }
        }
    })
}

async function runWith(event: string, payment: Record<string, unknown>, stored: typeof storedVerified | null | 'no-effect' = storedVerified) {
    const raw = verifiedEvent(event, payment)
    const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex')
    const { effects, calls } = makeEffects()
    if (stored === 'no-effect') {
        delete (effects as { findPaymentOrder?: unknown }).findPaymentOrder
    } else if (stored) {
        effects.findPaymentOrder = async () => stored
    }
    const res = await processWebhook({ rawBody: raw, signature: sig, eventId: `evt_${event}_${JSON.stringify(payment)}`, secret: WEBHOOK_SECRET, effects })
    return { res, calls }
}

describe('payment bar — captured, nothing refunded, matching amount and currency', () => {
    it('grants once on a captured, unrefunded payment that matches the stored order', async () => {
        const { res, calls } = await runWith('payment.captured', {})
        assert.strictEqual(res.status, 200)
        assert.strictEqual(calls.grant.length, 1)
        assert.strictEqual((calls.grant[0] as { email: string }).email, 'buyer@example.com')
    })

    it('grants on order.paid as well as payment.captured', async () => {
        const { calls } = await runWith('order.paid', {})
        assert.strictEqual(calls.grant.length, 1)
    })

    // Negative control 1: the provider has not marked the payment captured.
    it('refuses a payment the provider has only authorised', async () => {
        const { res, calls } = await runWith('payment.captured', { status: 'authorized' })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(calls.grant.length, 0)
        assert.strictEqual(calls.flip.length, 0)
        assert.ok(calls.warn.some((w) => w.includes('payment_not_captured')))
    })

    // Negative control 2: a partially refunded capture must not buy the full tier.
    it('refuses a partially refunded capture', async () => {
        const { calls } = await runWith('payment.captured', { amount_refunded: 500 })
        assert.strictEqual(calls.grant.length, 0)
        assert.ok(calls.warn.some((w) => w.includes('payment_refunded')))
    })

    it('refuses a capture the provider flags with a refund status even at zero refunded', async () => {
        const { calls } = await runWith('payment.captured', { refund_status: 'partial' })
        assert.strictEqual(calls.grant.length, 0)
    })

    // Negative control 3: money must match what the order was created for.
    it('refuses an amount that is not the stored order amount', async () => {
        const { calls } = await runWith('payment.captured', { amount: 1 })
        assert.strictEqual(calls.grant.length, 0)
        assert.ok(calls.warn.some((w) => w.includes('payment_amount_mismatch')))
    })

    it('refuses a currency that is not the stored order currency', async () => {
        const { calls } = await runWith('payment.captured', { currency: 'USD' })
        assert.strictEqual(calls.grant.length, 0)
        assert.ok(calls.warn.some((w) => w.includes('payment_currency_mismatch')))
    })

    // Negative control 4: no stored order means nothing to match against, so no grant.
    it('refuses when the order is not in the store', async () => {
        const { calls } = await runWith('payment.captured', {}, null)
        assert.strictEqual(calls.grant.length, 0)
        assert.ok(calls.warn.some((w) => w.includes('order_not_found')))
    })

    it('refuses when the order lookup is not wired at all (fail closed)', async () => {
        const { calls } = await runWith('payment.captured', {}, 'no-effect')
        assert.strictEqual(calls.grant.length, 0)
    })

    it('flips a sponsor slot only on a paid-in-full capture', async () => {
        const captured = await runWith('payment.captured', { order_id: 'spon_ORDER1', amount: 250000 })
        assert.strictEqual(captured.calls.flip.length, 1)
        const uncaptured = await runWith('payment.captured', { order_id: 'spon_ORDER1', amount: 250000, status: 'authorized' })
        assert.strictEqual(uncaptured.calls.flip.length, 0)
    })

    // Negative control 5: a subscription charge carries the same bar.
    it('refuses a subscription charge whose payment is not captured', async () => {
        const raw = JSON.stringify({
            event: 'subscription.charged',
            payload: {
                payment: { entity: { id: 'pay_SUB1', email: 'pro@example.com', status: 'authorized', amount_refunded: 0 } },
                subscription: { entity: { id: 'sub_1', notes: { plan: 'pro' }, status: 'active' } }
            }
        })
        const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex')
        const { effects, calls } = makeEffects()
        await processWebhook({ rawBody: raw, signature: sig, eventId: 'evt_sub_uncaptured', secret: WEBHOOK_SECRET, effects })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('grants a captured subscription charge', async () => {
        const raw = JSON.stringify({
            event: 'subscription.charged',
            payload: {
                payment: { entity: { id: 'pay_SUB2', status: 'captured', amount_refunded: 0 } },
                subscription: { entity: { id: 'sub_2', notes: { plan: 'pro' }, status: 'active' } }
            }
        })
        const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex')
        const { effects, calls } = makeEffects()
        effects.findSubscription = async () => ({ subscriptionId: 'sub_2', email: 'pro@example.com', plan: 'pro' })
        await processWebhook({ rawBody: raw, signature: sig, eventId: 'evt_sub_captured', secret: WEBHOOK_SECRET, effects })
        assert.strictEqual(calls.grant.length, 1)
        assert.strictEqual((calls.grant[0] as { tier: string }).tier, 'pro')
    })

    // The tier is the stored subscription's, never a default. A team subscriber whose charged
    // event carries no notes was granted `pro` by the default.
    it('grants the stored team plan when the charged event carries no notes', async () => {
        const raw = JSON.stringify({
            event: 'subscription.charged',
            payload: {
                payment: { entity: { id: 'pay_TEAM1', email: 'team@example.com', status: 'captured', amount_refunded: 0 } },
                subscription: { entity: { id: 'sub_team', status: 'active' } }
            }
        })
        const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex')
        const { effects, calls } = makeEffects()
        effects.findSubscription = async (subscriptionId) =>
            subscriptionId === 'sub_team' ? { subscriptionId: 'sub_team', email: 'team@example.com', plan: 'team' } : null
        await processWebhook({ rawBody: raw, signature: sig, eventId: 'evt_sub_team', secret: WEBHOOK_SECRET, effects })
        assert.strictEqual(calls.grant.length, 1)
        assert.deepStrictEqual(calls.grant[0], {
            email: 'team@example.com',
            tier: 'team',
            razorpayPaymentId: 'pay_TEAM1',
            razorpaySubscriptionId: 'sub_team'
        })
    })

    it('refuses a charged subscription with no stored row', async () => {
        const raw = JSON.stringify({
            event: 'subscription.charged',
            payload: {
                payment: { entity: { id: 'pay_SUB3', email: 'pro@example.com', status: 'captured', amount_refunded: 0 } },
                subscription: { entity: { id: 'sub_missing', notes: { plan: 'pro' }, status: 'active' } }
            }
        })
        const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex')
        const { effects, calls } = makeEffects()
        await processWebhook({ rawBody: raw, signature: sig, eventId: 'evt_sub_missing', secret: WEBHOOK_SECRET, effects })
        assert.strictEqual(calls.grant.length, 0)
        assert.ok(calls.warn.some((w) => w.includes('subscription_not_found')))
    })

    // Defence in depth: Razorpay always sends amount and currency, but a payment entity without
    // them must not pass the match by being skipped.
    it('refuses a captured payment with no amount', async () => {
        const { calls } = await runWith('payment.captured', { amount: undefined })
        assert.strictEqual(calls.grant.length, 0)
        assert.ok(calls.warn.some((w) => w.includes('payment_amount_mismatch')))
    })

    it('refuses a captured payment with no currency', async () => {
        const { calls } = await runWith('payment.captured', { currency: undefined })
        assert.strictEqual(calls.grant.length, 0)
        assert.ok(calls.warn.some((w) => w.includes('payment_currency_mismatch')))
    })
})

// ---------- The browser confirm path: the grant is the stored order's, never the caller's ----------
// Before this fix POST /payments/verify trusted `plan` and `email` from the body after the HMAC
// check and only looked the order up for `plan === 'verified'`, so a valid signature for the
// cheapest order bought any tier for any address. These controls fail if the grant is read from
// the request again.

const CONFIRM_SECRET = 'test_secret_123'

type ConfirmEffects = {
    connectDb: () => Promise<unknown>
    findPaymentOrder: (orderId: string) => Promise<unknown>
    findSubscription: (subscriptionId: string) => Promise<unknown>
    fetchPayment: (paymentId: string) => Promise<unknown>
    recordPaymentEvent: (input: { eventId?: string; paymentId?: string }) => Promise<boolean>
    grantEntitlement: (input: { email: string; tier: string }) => Promise<unknown>
    deletePaymentEvent?: (key: string) => Promise<unknown>
    logWarn: (message: string, meta?: Record<string, unknown>) => void
}

type ConfirmInput = {
    orderId?: string
    subscriptionId?: string
    paymentId: string
    signature: string
    requestedEmail: string
    requestedPlan: 'verified' | 'pro' | 'team'
    secret: string
    effects: ConfirmEffects
}

type ConfirmFn = (input: ConfirmInput) => Promise<{ status: number; body: Record<string, unknown> }>

// Loaded dynamically so this file still runs while the confirm path is being written: a missing
// export is one named failure here instead of a load error that hides every other test.
let processVerifyPayment: ConfirmFn | undefined

describe('POST /payments/verify — the grant comes from the stored order', () => {
    before(async () => {
        const mod = (await import('../routes/payments')) as unknown as { processVerifyPayment?: ConfirmFn }
        processVerifyPayment = mod.processVerifyPayment
    })

    function signed(orderId: string, paymentId: string): string {
        return crypto.createHmac('sha256', CONFIRM_SECRET).update(`${orderId}|${paymentId}`).digest('hex')
    }

    const cheapOrder = {
        orderId: 'order_CHEAP',
        email: 'buyer@example.com',
        plan: 'verified' as const,
        amount: 99900,
        currency: 'INR',
    }

    const captured = {
        id: 'pay_CHEAP1',
        order_id: 'order_CHEAP',
        status: 'captured',
        amount: 99900,
        currency: 'INR',
        amount_refunded: 0,
        refund_status: null,
    }

    function confirmEffects(options: {
        stored?: Record<string, unknown> | null
        subscription?: Record<string, unknown> | null
        payment?: Record<string, unknown> | null
    } = {}) {
        const calls = { grant: [] as Array<{ email: string; tier: string }>, record: [] as string[], warn: [] as string[] }
        const seen = new Set<string>()
        const effects: ConfirmEffects = {
            connectDb: async () => undefined,
            findPaymentOrder: async () => (options.stored === undefined ? cheapOrder : options.stored),
            findSubscription: async () => (options.subscription === undefined ? null : options.subscription),
            fetchPayment: async () => (options.payment === undefined ? captured : options.payment),
            recordPaymentEvent: async (input) => {
                const key = input.paymentId ?? 'no-payment'
                calls.record.push(key)
                if (seen.has(key)) return false
                seen.add(key)
                return true
            },
            grantEntitlement: async (input) => {
                calls.grant.push({ email: input.email, tier: input.tier })
            },
            logWarn: (message) => {
                calls.warn.push(message)
            },
        }
        return { effects, calls }
    }

    function call(overrides: Partial<ConfirmInput> = {}, effects: ConfirmEffects): Promise<{ status: number; body: Record<string, unknown> }> {
        if (!processVerifyPayment) throw new TypeError('processVerifyPayment is not exported by routes/payments')
        return processVerifyPayment({
            orderId: 'order_CHEAP',
            paymentId: 'pay_CHEAP1',
            signature: signed('order_CHEAP', 'pay_CHEAP1'),
            requestedEmail: 'buyer@example.com',
            requestedPlan: 'verified',
            secret: CONFIRM_SECRET,
            ...overrides,
            effects: overrides.effects ?? effects,
        })
    }

    // The blocker: a cheap order's valid signature asking for another address. A dearer tier with
    // an order reference is refused by the reference-shape control below before any lookup.
    it('refuses another email than the stored order', async () => {
        const { effects, calls } = confirmEffects()
        const res = await call({ requestedEmail: 'anyone@else.com' }, effects)
        assert.strictEqual(res.status, 400)
        assert.strictEqual(calls.grant.length, 0)
        assert.strictEqual(res.body.error, 'order_mismatch')
    })

    it('refuses a refunded order', async () => {
        const { effects, calls } = confirmEffects({ payment: { ...captured, amount_refunded: 500 } })
        const res = await call({}, effects)
        assert.strictEqual(res.status, 400)
        assert.strictEqual(calls.grant.length, 0)
        assert.strictEqual(res.body.error, 'payment_refunded')
    })

    it('refuses an order that is not captured', async () => {
        const { effects, calls } = confirmEffects({ payment: { ...captured, status: 'authorized' } })
        const res = await call({}, effects)
        assert.strictEqual(res.status, 400)
        assert.strictEqual(calls.grant.length, 0)
        assert.strictEqual(res.body.error, 'payment_not_captured')
    })

    it('refuses an unknown razorpay_order_id', async () => {
        const { effects, calls } = confirmEffects({ stored: null })
        const res = await call({}, effects)
        assert.strictEqual(res.status, 400)
        assert.strictEqual(calls.grant.length, 0)
        assert.strictEqual(res.body.error, 'order_not_found')
    })

    it('grants the stored tier to the stored email exactly once', async () => {
        const { effects, calls } = confirmEffects()
        const first = await call({}, effects)
        assert.strictEqual(first.status, 200)
        assert.deepStrictEqual(calls.grant, [{ email: 'buyer@example.com', tier: 'verified' }])
        // A replayed confirm (double click, retried request) must not grant twice.
        const second = await call({}, effects)
        assert.strictEqual(second.status, 200)
        assert.strictEqual(calls.grant.length, 1)
    })

    it('refuses a subscription confirm whose stored subscription is missing', async () => {
        const { effects, calls } = confirmEffects({ subscription: null })
        const signature = crypto
            .createHmac('sha256', CONFIRM_SECRET)
            .update('pay_SUB1|sub_1')
            .digest('hex')
        const res = await call(
            {
                orderId: undefined,
                subscriptionId: 'sub_1',
                paymentId: 'pay_SUB1',
                signature,
                requestedPlan: 'pro',
                requestedEmail: 'pro@example.com',
            },
            effects
        )
        assert.strictEqual(res.status, 400)
        assert.strictEqual(calls.grant.length, 0)
    })

    it('refuses a valid signature for an amount the order did not buy', async () => {
        const { effects, calls } = confirmEffects({ payment: { ...captured, amount: 100 } })
        const res = await call({}, effects)
        assert.strictEqual(res.status, 400)
        assert.strictEqual(calls.grant.length, 0)
    })

    // Defence in depth: Razorpay always sends amount and currency, but a payment entity without
    // them must not pass the match by being skipped.
    it('refuses a payment with no amount', async () => {
        const { amount: _amount, ...noAmount } = captured
        const { effects, calls } = confirmEffects({ payment: noAmount })
        const res = await call({}, effects)
        assert.strictEqual(res.status, 400)
        assert.strictEqual(res.body.error, 'amount_mismatch')
        assert.strictEqual(calls.grant.length, 0)
    })

    it('refuses a payment with no currency', async () => {
        const { currency: _currency, ...noCurrency } = captured
        const { effects, calls } = confirmEffects({ payment: noCurrency })
        const res = await call({}, effects)
        assert.strictEqual(res.status, 400)
        assert.strictEqual(res.body.error, 'currency_mismatch')
        assert.strictEqual(calls.grant.length, 0)
    })

    it('rejects mixed order and subscription references before provider or database work', async () => {
        const { effects, calls } = confirmEffects()
        let connects = 0
        let fetches = 0
        effects.connectDb = async () => {
            connects += 1
        }
        effects.fetchPayment = async () => {
            fetches += 1
            return captured
        }
        const res = await call({ subscriptionId: 'sub_EXTRA1' }, effects)
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'mixed_payment_reference' })
        assert.strictEqual(connects, 0)
        assert.strictEqual(fetches, 0)
        assert.strictEqual(calls.grant.length, 0)
    })

    it('rejects a reference shape that does not match the requested plan', async () => {
        const { effects, calls } = confirmEffects()
        const subscriptionSignature = crypto
            .createHmac('sha256', CONFIRM_SECRET)
            .update('pay_SUB1|sub_1')
            .digest('hex')
        const verifiedWithSubscription = await call(
            {
                orderId: undefined,
                subscriptionId: 'sub_1',
                paymentId: 'pay_SUB1',
                signature: subscriptionSignature,
                requestedPlan: 'verified',
            },
            effects
        )
        assert.strictEqual(verifiedWithSubscription.status, 400)
        assert.strictEqual(verifiedWithSubscription.body.error, 'mixed_payment_reference')

        const proWithOrder = await call({ requestedPlan: 'pro' }, effects)
        assert.strictEqual(proWithOrder.status, 400)
        assert.strictEqual(proWithOrder.body.error, 'mixed_payment_reference')
        assert.strictEqual(calls.grant.length, 0)
    })

    it('refuses a fetched payment whose id is not the signed payment id', async () => {
        const { effects, calls } = confirmEffects({ payment: { ...captured, id: 'pay_OTHER' } })
        const res = await call({}, effects)
        assert.strictEqual(res.status, 400)
        assert.strictEqual(res.body.error, 'payment_not_found')
        assert.strictEqual(calls.grant.length, 0)
    })

    it('refuses a fetched order payment whose signed order reference is missing or different', async () => {
        const { order_id: _orderId, ...withoutOrder } = captured
        const missing = confirmEffects({ payment: withoutOrder })
        const missingRes = await call({}, missing.effects)
        assert.strictEqual(missingRes.status, 400)
        assert.strictEqual(missingRes.body.error, 'payment_reference_mismatch')
        assert.strictEqual(missing.calls.grant.length, 0)

        const different = confirmEffects({ payment: { ...captured, order_id: 'order_OTHER' } })
        const differentRes = await call({}, different.effects)
        assert.strictEqual(differentRes.status, 400)
        assert.strictEqual(differentRes.body.error, 'payment_reference_mismatch')
        assert.strictEqual(different.calls.grant.length, 0)
    })

    it('accepts a subscription payment with no entity back-reference but refuses a different one', async () => {
        const subscription = { subscriptionId: 'sub_1', email: 'pro@example.com', plan: 'pro' as const }
        const subscriptionPayment = {
            id: 'pay_SUB1',
            subscription_id: 'sub_1',
            status: 'captured',
            amount: 49900,
            currency: 'INR',
            amount_refunded: 0,
            refund_status: null,
        }
        const signature = crypto
            .createHmac('sha256', CONFIRM_SECRET)
            .update('pay_SUB1|sub_1')
            .digest('hex')
        const input = {
            orderId: undefined,
            subscriptionId: 'sub_1',
            paymentId: 'pay_SUB1',
            signature,
            requestedPlan: 'pro' as const,
            requestedEmail: 'pro@example.com',
        }

        const missing = confirmEffects({
            subscription,
            payment: { ...subscriptionPayment, subscription_id: undefined },
        })
        const missingRes = await call(input, missing.effects)
        assert.strictEqual(missingRes.status, 200)
        assert.deepStrictEqual(missing.calls.grant, [{ email: 'pro@example.com', tier: 'pro' }])

        const different = confirmEffects({
            subscription,
            payment: { ...subscriptionPayment, subscription_id: 'sub_OTHER' },
        })
        const differentRes = await call(input, different.effects)
        assert.strictEqual(differentRes.status, 400)
        assert.strictEqual(differentRes.body.error, 'payment_reference_mismatch')
        assert.strictEqual(different.calls.grant.length, 0)
    })

    it('refuses a signature that does not match the order (negative control)', async () => {
        const { effects, calls } = confirmEffects()
        const res = await call({ signature: 'deadbeef' }, effects)
        assert.strictEqual(res.status, 400)
        assert.strictEqual(calls.grant.length, 0)
        assert.strictEqual(res.body.error, 'invalid_signature')
    })
})

// ---------- A failed grant must be retryable, not answered "ok" forever ----------
// The confirm path commits its dedupe key before the grant, exactly like the webhook. Without an
// unpublish, one Mongo blip on the grant leaves the key in place and every retry dedupes past the
// failure: the customer is told 200 {"ok":true} and holds nothing, permanently.

describe('confirm dedupe key is removed when the grant fails', () => {
    before(async () => {
        if (!processVerifyPayment) {
            const mod = (await import('../routes/payments')) as unknown as { processVerifyPayment?: ConfirmFn }
            processVerifyPayment = mod.processVerifyPayment
        }
    })

    function retryableEffects() {
        const keys = new Set<string>()
        const recordedKeys: string[] = []
        const deleted: string[] = []
        const grants: Array<{ email: string; tier: string }> = []
        const warns: string[] = []
        let grantFails = true
        const effects: ConfirmEffects = {
            connectDb: async () => undefined,
            findPaymentOrder: async () => ({
                orderId: 'order_CHEAP',
                email: 'buyer@example.com',
                plan: 'verified' as const,
                amount: 99900,
                currency: 'INR',
            }),
            findSubscription: async () => null,
            fetchPayment: async () => ({
                id: 'pay_CHEAP1',
                order_id: 'order_CHEAP',
                status: 'captured',
                amount: 99900,
                currency: 'INR',
                amount_refunded: 0,
                refund_status: null,
            }),
            recordPaymentEvent: async (input) => {
                const key = input.eventId ?? `verify:${input.paymentId ?? 'none'}`
                recordedKeys.push(key)
                if (keys.has(key)) return false
                keys.add(key)
                return true
            },
            grantEntitlement: async (input) => {
                if (grantFails) throw new Error('mongo blip on grant')
                grants.push({ email: input.email, tier: input.tier })
            },
            deletePaymentEvent: async (key) => {
                deleted.push(key)
                keys.delete(key)
            },
            logWarn: (message) => {
                warns.push(message)
            },
        }
        const confirm = () => {
            if (!processVerifyPayment) throw new TypeError('processVerifyPayment is not exported by routes/payments')
            return processVerifyPayment({
                orderId: 'order_CHEAP',
                paymentId: 'pay_CHEAP1',
                signature: crypto.createHmac('sha256', 'test_secret_123').update('order_CHEAP|pay_CHEAP1').digest('hex'),
                requestedEmail: 'buyer@example.com',
                requestedPlan: 'verified',
                secret: 'test_secret_123',
                effects,
            })
        }
        return {
            confirm,
            setGrantFails: (value: boolean) => {
                grantFails = value
            },
            keys,
            recordedKeys,
            deleted,
            grants,
            warns,
        }
    }

    it('returns an error on the failed grant and lets the retry grant exactly once', async () => {
        const h = retryableEffects()
        await assert.rejects(h.confirm(), /mongo blip on grant/)
        assert.strictEqual(h.grants.length, 0)
        const failedKey = h.recordedKeys[0]

        // The client retries the same confirm. With the key still committed the retry dedupes
        // past the failure and answers 200 ok while granting nothing.
        h.setGrantFails(false)
        const retry = await h.confirm()
        assert.strictEqual(retry.status, 200)
        assert.deepStrictEqual(retry.body, { ok: true })
        assert.deepStrictEqual(h.grants, [{ email: 'buyer@example.com', tier: 'verified' }])

        // The very key the failed attempt committed is the one unpublish removed, and the
        // successful retry then committed it again so a further replay still dedupes.
        assert.deepStrictEqual(h.deleted, [failedKey])
        assert.strictEqual(h.keys.has(failedKey), true)

        // A further replay still dedupes: exactly one grant for the one payment.
        const replay = await h.confirm()
        assert.strictEqual(replay.status, 200)
        assert.strictEqual(h.grants.length, 1)
    })
})

// ---------- One payment grants once, whichever caller arrives first ----------
// The browser confirm path and Razorpay's webhook are two arrivals of the same money. Confirm
// deduped on the payment id and the webhook on its event id, so a payment confirmed in the browser
// after `payment.captured` granted twice: the reviewer proved both orderings. The fence is now
// money-scoped, so one payment id yields at most one grantEntitlement call in total.

describe('one payment grants once across the confirm path and the webhook', () => {
    before(async () => {
        if (!processVerifyPayment) {
            const mod = (await import('../routes/payments')) as unknown as { processVerifyPayment?: ConfirmFn }
            processVerifyPayment = mod.processVerifyPayment
        }
    })

    const order = {
        orderId: 'order_V1',
        email: 'buyer@example.com',
        plan: 'verified' as const,
        amount: 99900,
        currency: 'INR',
    }
    const captured = {
        id: 'pay_V1',
        order_id: 'order_V1',
        email: 'buyer@example.com',
        status: 'captured',
        amount: 99900,
        currency: 'INR',
        amount_refunded: 0,
        refund_status: null,
    }

    function moneyStore() {
        const keys = new Set<string>()
        const grants: Array<{ email: string; tier: string; by: string }> = []
        const deleted: string[] = []
        const warns: string[] = []
        // Both callers' fakes key on the same recorded key, exactly like payment_events' unique
        // key. Different keys for one payment is what produced the double grant.
        const record = async (input: { eventId?: string; paymentId?: string }) => {
            const key = input.eventId ?? `no-key:${input.paymentId ?? ''}`
            if (keys.has(key)) return false
            keys.add(key)
            return true
        }
        const confirmEffects: ConfirmEffects = {
            connectDb: async () => undefined,
            findPaymentOrder: async () => order,
            findSubscription: async () => null,
            fetchPayment: async () => captured,
            recordPaymentEvent: record,
            grantEntitlement: async (input) => {
                grants.push({ email: input.email, tier: input.tier, by: 'confirm' })
            },
            deletePaymentEvent: async (key) => {
                deleted.push(key)
                keys.delete(key)
            },
            logWarn: (message) => {
                warns.push(message)
            },
        }
        const webhookEffects: WebhookEffects = {
            connectDb: async () => undefined,
            recordPaymentEvent: record,
            findPaymentOrder: async () => order,
            findSubscription: async () => null,
            grantEntitlement: async (input) => {
                grants.push({ email: input.email, tier: input.tier, by: 'webhook' })
            },
            markSlotOrderPaid: async () => true,
            deletePaymentEvent: async (key) => {
                deleted.push(key)
                keys.delete(key)
            },
            logWarn: (message) => {
                warns.push(message)
            },
        }
        const confirm = () => {
            if (!processVerifyPayment) throw new TypeError('processVerifyPayment is not exported by routes/payments')
            return processVerifyPayment({
                orderId: 'order_V1',
                paymentId: 'pay_V1',
                signature: crypto.createHmac('sha256', CONFIRM_SECRET).update('order_V1|pay_V1').digest('hex'),
                requestedEmail: 'buyer@example.com',
                requestedPlan: 'verified',
                secret: CONFIRM_SECRET,
                effects: confirmEffects,
            })
        }
        const webhook = () => {
            const raw = JSON.stringify({
                event: 'payment.captured',
                payload: { payment: { entity: captured } },
            })
            const signature = crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex')
            return processWebhook({
                rawBody: raw,
                signature,
                eventId: 'evt_f3_captured',
                secret: WEBHOOK_SECRET,
                effects: webhookEffects,
            })
        }
        return { keys, grants, deleted, warns, confirm, webhook }
    }

    it('grants once when the webhook arrives before the browser confirm', async () => {
        const h = moneyStore()
        const hook = await h.webhook()
        assert.strictEqual(hook.status, 200)
        assert.strictEqual(h.grants.length, 1)
        assert.strictEqual(h.grants[0].by, 'webhook')

        const browser = await h.confirm()
        assert.strictEqual(browser.status, 200)
        assert.deepStrictEqual(browser.body, { ok: true })
        assert.strictEqual(h.grants.length, 1)
    })

    it('grants once when the browser confirm arrives before the webhook', async () => {
        const h = moneyStore()
        const browser = await h.confirm()
        assert.strictEqual(browser.status, 200)
        assert.strictEqual(h.grants.length, 1)
        assert.strictEqual(h.grants[0].by, 'confirm')

        const hook = await h.webhook()
        assert.strictEqual(hook.status, 200)
        assert.strictEqual(h.grants.length, 1)
    })
})

// ---------- Route wiring controls: stricter verify limiting and explicit unsigned development access ----------

function withPaymentsEnv<T>(overrides: Record<string, string | undefined>, run: () => Promise<T>): Promise<T> {
    const saved = { ...process.env }
    const seller = { ...SELLER }
    Object.assign(SELLER, EXAMPLE_SELLER)
    Object.assign(process.env, {
        MONGODB_URI: 'mongodb://localhost:27017',
        MONGODB_DB: 'whyknot_test',
        ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
        ADMIN_JWT_SECRET: 'test-secret-test-secret-test-secret',
        RAZORPAY_KEY_ID: 'rzp_test_dummy',
        RAZORPAY_KEY_SECRET: 'dummy_secret',
        TRUST_PROXY_FORWARDED: '1',
        ...overrides,
    })
    for (const [key, value] of Object.entries(overrides)) {
        if (value === undefined) delete process.env[key]
    }
    return run().finally(() => {
        Object.assign(SELLER, seller)
        for (const key of Object.keys(process.env)) {
            if (!(key in saved)) delete process.env[key]
        }
        for (const [key, value] of Object.entries(saved)) {
            if (value !== undefined) process.env[key] = value
        }
    })
}

describe('payments route money hardening', () => {
    it('returns 429 after ten verify attempts in a minute', async () => {
        await withPaymentsEnv({}, async () => {
            let lastStatus = 0
            for (let i = 0; i < 11; i += 1) {
                const res = await paymentsRouter.request('/payments/verify', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.10' },
                    body: '{}',
                })
                lastStatus = res.status
            }
            assert.strictEqual(lastStatus, 429)
        })
    })

    it('refuses an unsigned development webhook unless the explicit escape hatch is enabled', async () => {
        await withPaymentsEnv({ NODE_ENV: 'development', RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS: undefined }, async () => {
            const res = await paymentsRouter.request('/payments/webhook', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.11' },
                body: 'not-json',
            })
            assert.strictEqual(res.status, 503)
            assert.deepStrictEqual(await res.json(), { error: 'webhook_not_configured' })
        })

        await withPaymentsEnv({ NODE_ENV: 'development', RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS: '1' }, async () => {
            const res = await paymentsRouter.request('/payments/webhook', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '198.51.100.12' },
                body: 'not-json',
            })
            assert.strictEqual(res.status, 400)
            assert.deepStrictEqual(await res.json(), { error: 'invalid_json' })
        })
    })
})

// ---------- A refund or a cancelled subscription takes the tier back (F2/F3, 4 Dec 2026) ----------
//
// Razorpay has no `payment.refunded` event; refunds arrive as refund.created / refund.processed /
// refund.failed with payload.refund.entity.payment_id, joined to the tier we already store. Only a
// FULL refund revokes: a partial refund keeps what the buyer still paid for.

type RevokeCall = {
    email: string
    tier: string
    reason: string
    razorpayPaymentId?: string
    razorpayRefundId?: string
    razorpaySubscriptionId?: string
}

function signedEvent(event: string, payload: Record<string, unknown>) {
    const raw = JSON.stringify({ event, payload })
    return { raw, sig: crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex') }
}

function revokeEffects(
    holder: { email: string; tier: 'verified' | 'pro' | 'team' } | null = { email: 'buyer@example.com', tier: 'team' },
    overrides: Partial<WebhookEffects> = {},
) {
    const base = makeEffects()
    const revokes: RevokeCall[] = []
    const effects: WebhookEffects = {
        ...base.effects,
        findEntitlementForPayment: async () => holder,
        revokeEntitlement: async (input) => {
            revokes.push(input as RevokeCall)
        },
        ...overrides,
    }
    return { effects, revokes, calls: base.calls }
}

const fullRefundPayload = {
    refund: { entity: { id: 'rfnd_TEAM1', payment_id: 'pay_TEAM1', amount: 149900, status: 'processed' } },
    payment: {
        entity: {
            id: 'pay_TEAM1',
            order_id: 'order_TEAM1',
            amount: 149900,
            amount_refunded: 149900,
            refund_status: 'full',
            status: 'refunded',
        },
    },
}

/** Whether a refund was full is read from the payment as it is now, never from the message. */
const livePayment = { fetchPayment: async () => fullRefundPayload.payment.entity }

describe('refund, cancellation and the grant that must not come back', () => {
    it('revokes the tier a full refund returned', async () => {
        const { effects, revokes } = revokeEffects(undefined, livePayment)
        const { raw, sig } = signedEvent('refund.processed', { refund: fullRefundPayload.refund })
        const res = await processWebhook({
            rawBody: raw,
            signature: sig,
            eventId: 'evt_refund_full_1',
            secret: WEBHOOK_SECRET,
            effects,
        })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(revokes.length, 1)
        assert.strictEqual(revokes[0].tier, 'team')
        assert.strictEqual(revokes[0].email, 'buyer@example.com')
        assert.strictEqual(revokes[0].reason, 'refunded')
        assert.strictEqual(revokes[0].razorpayPaymentId, 'pay_TEAM1')
        assert.strictEqual(revokes[0].razorpayRefundId, 'rfnd_TEAM1')
    })

    it('revokes on refund.created only once the refund is processed', async () => {
        const { effects, revokes } = revokeEffects(undefined, livePayment)
        const processed = signedEvent('refund.created', fullRefundPayload)
        const first = await processWebhook({
            rawBody: processed.raw,
            signature: processed.sig,
            eventId: 'evt_refund_created_processed',
            secret: WEBHOOK_SECRET,
            effects,
        })
        assert.strictEqual(first.status, 200)
        assert.strictEqual(revokes.length, 1, 'a processed refund revokes even on refund.created')

        const pendingPayload = {
            ...fullRefundPayload,
            refund: { entity: { ...fullRefundPayload.refund.entity, status: 'pending' } },
        }
        const pending = signedEvent('refund.created', pendingPayload)
        const second = await processWebhook({
            rawBody: pending.raw,
            signature: pending.sig,
            eventId: 'evt_refund_created_pending',
            secret: WEBHOOK_SECRET,
            effects,
        })
        assert.strictEqual(second.status, 200)
        assert.strictEqual(revokes.length, 1, 'a pending refund has not returned the money yet')
    })

    it('keeps the tier on a partial refund', async () => {
        const { effects, revokes, calls } = revokeEffects(undefined, {
            fetchPayment: async () => ({
                id: 'pay_TEAM1', status: 'captured', amount: 149900, amount_refunded: 50000, refund_status: 'partial',
            }),
        })
        const partial = {
            refund: { entity: { id: 'rfnd_PART1', payment_id: 'pay_TEAM1', amount: 50000, status: 'processed' } },
            payment: {
                entity: {
                    id: 'pay_TEAM1',
                    amount: 149900,
                    amount_refunded: 50000,
                    refund_status: 'partial',
                    status: 'captured',
                },
            },
        }
        const { raw, sig } = signedEvent('refund.processed', partial)
        const res = await processWebhook({
            rawBody: raw,
            signature: sig,
            eventId: 'evt_refund_partial',
            secret: WEBHOOK_SECRET,
            effects,
        })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(revokes.length, 0, 'a partial refund does not revoke what the buyer still paid for')
        assert.ok(calls.warn.includes('refund_partial_ignored'))
    })

    it('does nothing for a failed refund', async () => {
        const { effects, revokes } = revokeEffects(undefined, livePayment)
        const { raw, sig } = signedEvent('refund.failed', {
            refund: { entity: { id: 'rfnd_BAD', payment_id: 'pay_TEAM1', amount: 149900, status: 'failed' } },
            payment: { entity: { id: 'pay_TEAM1', amount: 149900, status: 'captured' } },
        })
        const res = await processWebhook({
            rawBody: raw,
            signature: sig,
            eventId: 'evt_refund_failed',
            secret: WEBHOOK_SECRET,
            effects,
        })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(revokes.length, 0)
    })

    it('logs and settles when a refund finds no entitlement', async () => {
        const { effects, revokes, calls } = revokeEffects(null, livePayment)
        const { raw, sig } = signedEvent('refund.processed', fullRefundPayload)
        const res = await processWebhook({
            rawBody: raw,
            signature: sig,
            eventId: 'evt_refund_unknown',
            secret: WEBHOOK_SECRET,
            effects,
        })
        assert.strictEqual(res.status, 200, 'an unknown refund is settled, never retried forever')
        assert.strictEqual(revokes.length, 0)
        assert.ok(calls.warn.includes('refund_no_entitlement'))
    })

    it('revokes the stored tier when a subscription is cancelled', async () => {
        const { effects, revokes } = revokeEffects(null, {
            findSubscription: async () => ({ subscriptionId: 'sub_TEAM9', email: 'team@example.com', plan: 'team' }),
        })
        const { raw, sig } = signedEvent('subscription.cancelled', {
            subscription: { entity: { id: 'sub_TEAM9', status: 'cancelled' } },
        })
        const res = await processWebhook({
            rawBody: raw,
            signature: sig,
            eventId: 'evt_sub_cancelled',
            secret: WEBHOOK_SECRET,
            effects,
        })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(revokes.length, 1)
        assert.strictEqual(revokes[0].tier, 'team')
        assert.strictEqual(revokes[0].email, 'team@example.com')
        assert.strictEqual(revokes[0].reason, 'cancelled')
        assert.strictEqual(revokes[0].razorpaySubscriptionId, 'sub_TEAM9')
    })

    it('revokes the stored tier when a subscription expires (revoke-parity with cancelled)', async () => {
        const { effects, revokes } = revokeEffects(null, {
            findSubscription: async () => ({ subscriptionId: 'sub_TEAM9', email: 'team@example.com', plan: 'team' }),
        })
        const { raw, sig } = signedEvent('subscription.expired', {
            subscription: { entity: { id: 'sub_TEAM9', status: 'expired' } },
        })
        const res = await processWebhook({
            rawBody: raw,
            signature: sig,
            eventId: 'evt_sub_expired',
            secret: WEBHOOK_SECRET,
            effects,
        })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(revokes.length, 1)
        assert.strictEqual(revokes[0].reason, 'cancelled')
        assert.strictEqual(revokes[0].razorpaySubscriptionId, 'sub_TEAM9')
    })

    it('leaves a paused subscription alone', async () => {
        const { effects, revokes } = revokeEffects(null, {
            findSubscription: async () => ({ subscriptionId: 'sub_TEAM9', email: 'team@example.com', plan: 'team' }),
        })
        const { raw, sig } = signedEvent('subscription.paused', {
            subscription: { entity: { id: 'sub_TEAM9', status: 'paused' } },
        })
        const res = await processWebhook({
            rawBody: raw,
            signature: sig,
            eventId: 'evt_sub_paused',
            secret: WEBHOOK_SECRET,
            effects,
        })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(revokes.length, 0, 'a pause still bills the period the buyer paid for')
    })

    // F3: the grant key is money-scoped and must only be unpublished when the GRANT failed. A later
    // side effect that throws (the sponsor flip) must not reopen a settled grant, or an old captured
    // event redelivered after a refund re-activates the tier the refund just took back.
    it('does not re-grant on redelivery when only a later side effect failed', async () => {
        const base = makeEffects()
        const grants: unknown[] = []
        const effects: WebhookEffects = {
            ...base.effects,
            findPaymentOrder: async () => ({
                orderId: 'order_TEAM1',
                email: 'buyer@example.com',
                plan: 'team',
                amount: 149900,
                currency: 'INR',
            }),
            grantEntitlement: async (input) => {
                grants.push(input)
            },
            markSlotOrderPaid: async () => {
                throw new Error('slot flip blew up')
            },
        }
        const { raw, sig } = signedEvent('payment.captured', {
            payment: {
                entity: {
                    id: 'pay_TEAM1',
                    order_id: 'order_TEAM1',
                    email: 'buyer@example.com',
                    amount: 149900,
                    currency: 'INR',
                    status: 'captured',
                    amount_refunded: 0,
                },
            },
        })
        await assert.rejects(() =>
            processWebhook({ rawBody: raw, signature: sig, eventId: 'evt_cap_flip_1', secret: WEBHOOK_SECRET, effects }),
        )
        assert.strictEqual(grants.length, 1)
        assert.ok(!base.calls.deleted.includes('grant:pay_TEAM1'), 'the grant key must survive a later side effect failing')
        assert.ok(base.calls.deleted.includes('evt_cap_flip_1'), 'the event key is still unpublished so the slot retries')

        await assert.rejects(() =>
            processWebhook({ rawBody: raw, signature: sig, eventId: 'evt_cap_flip_2', secret: WEBHOOK_SECRET, effects }),
        )
        assert.strictEqual(grants.length, 1, 'a redelivered captured event must not grant a second time')
    })
})

// F3, first half: the signed body was true when Razorpay produced the event, not when we process it.
{
    describe('the grant bar reads the live payment, not the signed body alone', () => {
        it('refuses a grant the stale payload still claims', async () => {
            const base = makeEffects()
            const grants: unknown[] = []
            const effects: WebhookEffects = {
                ...base.effects,
                findPaymentOrder: async () => ({
                    orderId: 'order_TEAM1',
                    email: 'buyer@example.com',
                    plan: 'team',
                    amount: 149900,
                    currency: 'INR',
                }),
                fetchPayment: async () => ({
                    id: 'pay_TEAM1',
                    order_id: 'order_TEAM1',
                    status: 'captured',
                    amount: 149900,
                    currency: 'INR',
                    amount_refunded: 149900,
                    refund_status: 'full',
                }),
                grantEntitlement: async (input) => {
                    grants.push(input)
                },
            }
            const { raw, sig } = signedEvent('payment.captured', {
                payment: {
                    entity: {
                        id: 'pay_TEAM1',
                        order_id: 'order_TEAM1',
                        email: 'buyer@example.com',
                        amount: 149900,
                        currency: 'INR',
                        status: 'captured',
                        amount_refunded: 0,
                    },
                },
            })
            const res = await processWebhook({
                rawBody: raw,
                signature: sig,
                eventId: 'evt_stale_captured',
                secret: WEBHOOK_SECRET,
                effects,
            })
            assert.strictEqual(res.status, 200)
            assert.strictEqual(grants.length, 0, 'a refunded payment must not grant even from an old captured event')
            assert.ok(base.calls.warn.includes('payment_refunded'), 'the refusal is the refund, not a missing capture')
        })

        it('refuses a captured event whose live payment is no longer captured at all', async () => {
            const base = makeEffects()
            const grants: unknown[] = []
            const effects: WebhookEffects = {
                ...base.effects,
                findPaymentOrder: async () => ({
                    orderId: 'order_TEAM1',
                    email: 'buyer@example.com',
                    plan: 'team',
                    amount: 149900,
                    currency: 'INR',
                }),
                fetchPayment: async () => ({ id: 'pay_TEAM1', status: 'refunded', amount: 149900, currency: 'INR' }),
                grantEntitlement: async (input) => {
                    grants.push(input)
                },
            }
            const { raw, sig } = signedEvent('payment.captured', {
                payment: {
                    entity: {
                        id: 'pay_TEAM1',
                        order_id: 'order_TEAM1',
                        email: 'buyer@example.com',
                        amount: 149900,
                        currency: 'INR',
                        status: 'captured',
                        amount_refunded: 0,
                    },
                },
            })
            await processWebhook({
                rawBody: raw,
                signature: sig,
                eventId: 'evt_stale_uncaptured',
                secret: WEBHOOK_SECRET,
                effects,
            })
            assert.strictEqual(grants.length, 0)
            assert.ok(base.calls.warn.includes('payment_not_captured'))
        })
    })
}

// Jay's pricing pick, 4 Dec 2026: the one-time tier is "Claim your site" at Rs 2,999.
// This is a canary, not a computation: if the amount or the name moves without his word,
// this fails and a human reads it before a buyer is charged the wrong number.
describe('the one-time claim price is Jay\'s Rs 2,999', () => {
    it('charges 299900 paise and names the tier "Claim your site"', async () => {
        const { PLANS } = (await import('../utils/razorpay')) as unknown as {
            PLANS: { verified: { amountPaise: number; label: string; kind: string; currency: string } }
        }
        assert.strictEqual(PLANS.verified.amountPaise, 299900)
        assert.strictEqual(PLANS.verified.label, 'Claim your site')
        assert.strictEqual(PLANS.verified.currency, 'INR')
        assert.strictEqual(PLANS.verified.kind, 'one_time')
    })
})

// ---------- GET /api/payments/status requires admin authentication ----------

const TEST_JWT_SECRET = 'test-admin-jwt-secret-at-least-32-chars-long'
const TEST_BCRYPT_HASH = '$2b$12$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ01234'

async function withAdminEnv<T>(fn: () => Promise<T>): Promise<T> {
    const prev = {
        MONGODB_URI: process.env.MONGODB_URI,
        MONGODB_DB: process.env.MONGODB_DB,
        ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
        ADMIN_JWT_SECRET: process.env.ADMIN_JWT_SECRET
    }
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/test'
    process.env.MONGODB_DB = 'whyknot_test'
    process.env.ADMIN_PASSWORD_HASH = TEST_BCRYPT_HASH
    process.env.ADMIN_JWT_SECRET = TEST_JWT_SECRET
    try {
        return await fn()
    } finally {
        for (const [key, val] of Object.entries(prev)) {
            if (val === undefined) {
                delete process.env[key]
            } else {
                process.env[key] = val
            }
        }
    }
}

describe('GET /api/payments/status admin authentication', () => {
    it('returns 401 without an adminToken cookie before env or DB access', async () => {
        const app = new Hono()
        app.route('/api', paymentsRouter)
        const res = await app.request('/api/payments/status?email=customer%40example.com')
        assert.strictEqual(res.status, 401)
        assert.deepStrictEqual(await res.json(), { error: 'unauthorized' })
    })

    it('returns 401 before email validation when adminToken cookie is missing', async () => {
        const app = new Hono()
        app.route('/api', paymentsRouter)
        const res = await app.request('/api/payments/status?email=not-an-email')
        assert.strictEqual(res.status, 401)
        assert.deepStrictEqual(await res.json(), { error: 'unauthorized' })
    })

    it('returns 401 for a malformed adminToken cookie before env or DB access', async () => {
        const app = new Hono()
        app.route('/api', paymentsRouter)
        const res = await app.request('/api/payments/status?email=customer%40example.com', {
            headers: { Cookie: 'adminToken=not-a-valid-jwt' }
        })
        assert.strictEqual(res.status, 401)
        assert.deepStrictEqual(await res.json(), { error: 'invalid_token' })
    })

    it('returns 401 for an adminToken signed with the wrong secret', async () => {
        await withAdminEnv(async () => {
            const badToken = await sign(
                { sub: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 },
                'wrong-secret-key-that-is-also-32-chars-long',
                'HS256'
            )
            const app = new Hono()
            app.route('/api', paymentsRouter)
            const res = await app.request('/api/payments/status?email=customer%40example.com', {
                headers: { Cookie: `adminToken=${badToken}` }
            })
            assert.strictEqual(res.status, 401)
            assert.deepStrictEqual(await res.json(), { error: 'invalid_token' })
        })
    })

    it('returns 401 for an expired adminToken', async () => {
        await withAdminEnv(async () => {
            const expiredToken = await sign(
                { sub: 'admin', exp: Math.floor(Date.now() / 1000) - 60 },
                TEST_JWT_SECRET,
                'HS256'
            )
            const app = new Hono()
            app.route('/api', paymentsRouter)
            const res = await app.request('/api/payments/status?email=customer%40example.com', {
                headers: { Cookie: `adminToken=${expiredToken}` }
            })
            assert.strictEqual(res.status, 401)
            assert.deepStrictEqual(await res.json(), { error: 'token_expired' })
        })
    })

    it('returns 401 for a valid JWT with a non-admin subject', async () => {
        await withAdminEnv(async () => {
            const nonAdminToken = await sign(
                { sub: 'customer', exp: Math.floor(Date.now() / 1000) + 3600 },
                TEST_JWT_SECRET,
                'HS256'
            )
            const app = new Hono()
            app.route('/api', paymentsRouter)
            const res = await app.request('/api/payments/status?email=customer%40example.com', {
                headers: { Cookie: `adminToken=${nonAdminToken}` }
            })
            assert.strictEqual(res.status, 401)
            assert.deepStrictEqual(await res.json(), { error: 'unauthorized' })
        })
    })

    it('allows a valid adminToken through to email validation on paymentsRouter', async () => {
        await withAdminEnv(async () => {
            const validToken = await sign(
                { sub: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 },
                TEST_JWT_SECRET,
                'HS256'
            )
            const app = new Hono()
            app.route('/api', paymentsRouter)
            const res = await app.request('/api/payments/status?email=not-an-email', {
                headers: { Origin: 'https://whyknot.live', Cookie: `adminToken=${validToken}` }
            })
            assert.strictEqual(res.status, 400)
            assert.deepStrictEqual(await res.json(), { error: 'invalid_email' })
        })
    })

    it('returns entitlement data for a valid adminToken and never touches DB when unauthenticated', async () => {
        await withAdminEnv(async () => {
            let dbConnects = 0
            const lookups: string[] = []
            const updatedAt = '2026-10-08T12:00:00.000Z'

            const app = new Hono()
            app.get(
                '/api/payments/status',
                verifyAdminToken,
                createPaymentStatusHandler({
                    connectDb: async () => {
                        dbConnects += 1
                    },
                    getEntitlement: async (email) => {
                        lookups.push(email)
                        if (email === 'customer@example.com') {
                            return { tier: 'pro', status: 'active', updatedAt }
                        }
                        return null
                    }
                })
            )

            // Unauthenticated request must fail closed without touching DB.
            const unauthRes = await app.request('/api/payments/status?email=customer%40example.com')
            assert.strictEqual(unauthRes.status, 401)
            assert.strictEqual(dbConnects, 0)
            assert.strictEqual(lookups.length, 0)

            // Authenticated admin request returns entitlement details.
            const validToken = await sign(
                { sub: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 },
                TEST_JWT_SECRET,
                'HS256'
            )
            const okRes = await app.request('/api/payments/status?email=customer%40example.com', {
                headers: { Origin: 'https://whyknot.live', Cookie: `adminToken=${validToken}` }
            })
            assert.strictEqual(okRes.status, 200)
            assert.deepStrictEqual(await okRes.json(), {
                tier: 'pro',
                status: 'active',
                updatedAt
            })
            assert.strictEqual(dbConnects, 1)
            assert.deepStrictEqual(lookups, ['customer@example.com'])

            // Authenticated admin request for unknown email returns none.
            const noneRes = await app.request('/api/payments/status?email=nobody%40example.com', {
                headers: { Origin: 'https://whyknot.live', Cookie: `adminToken=${validToken}` }
            })
            assert.strictEqual(noneRes.status, 200)
            assert.deepStrictEqual(await noneRes.json(), { tier: null, status: 'none' })
        })
    })
})

// ---------- Gap 4: per-email recent-order dedupe + stricter limit (12 Dec 2026) ----------
//
// Before payments are ever configured, create-order/create-subscription must not insert a
// fresh pending order per call: a same-email+plan create inside the dedupe window reuses
// the recent order, and creates per email are capped per hour well under the global
// 100/min/IP bound. The race is fenced by the dedupeKey unique index (mongo.ts, votes
// fence pattern): the loser of two concurrent inserts re-reads and returns the winner.

type FakeCreateRow = {
    email: string
    plan: string
    status: string
    createdAt: Date
    orderId?: string
    subscriptionId?: string
    amount?: number
    currency?: string
    dedupeKey?: string
}

function makeCreateOnce(seed: FakeCreateRow[] = [], opts: { delayInsert?: boolean; now?: Date } = {}) {
    const rows = [...seed]
    const calls = { external: 0, inserts: [] as FakeCreateRow[] }
    let seq = 0
    const nowDate = opts.now ?? new Date('2026-12-12T12:00:00.000Z')
    const effects = {
        now: () => nowDate,
        findRecent: async (email: string, plan: string, since: Date) =>
            rows
                .filter((r) => r.email === email && r.plan === plan && r.status === 'created' && r.createdAt >= since)
                .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null,
        countRecentHour: async (email: string, since: Date) => {
            const inWindow = rows
                .filter((r) => r.email === email && r.createdAt >= since)
                .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
            return { count: inWindow.length, oldestCreatedAt: inWindow[0]?.createdAt ?? null }
        },
        createExternal: async () => {
            calls.external += 1
            seq += 1
            return { id: `order_fake_${seq}`, amount: 299900, currency: 'INR', status: 'created' }
        },
        insertCreate: async (doc: FakeCreateRow) => {
            if (opts.delayInsert) await new Promise((r) => setTimeout(r, 5))
            if (doc.dedupeKey && rows.some((r) => r.dedupeKey === doc.dedupeKey)) {
                throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
            }
            rows.push(doc)
            calls.inserts.push(doc)
        },
    }
    const createOrder = () =>
        createOnceIdempotent({
            email: 'ada@example.com',
            plan: 'verified',
            buildDoc: (ext, dedupeKey, now) => ({
                email: 'ada@example.com', plan: 'verified', status: 'created', createdAt: now,
                orderId: ext.id, amount: ext.amount, currency: ext.currency, dedupeKey,
            }),
            externalBody: (ext) => ({ orderId: ext.id, amount: ext.amount, currency: ext.currency, keyId: 'rzp_test' }),
            existingBody: (row) => ({ orderId: row.orderId, amount: row.amount, currency: row.currency, keyId: 'rzp_test' }),
            effects,
        })
    return { rows, calls, effects, createOrder, nowDate }
}

describe('gap 4: per-email recent-order dedupe + stricter create limit', () => {
    it('pins the named window and limit values (15m dedupe / 5 per hour, sponsor-hold precedent)', () => {
        assert.strictEqual(ORDER_DEDUPE_WINDOW_MS, 15 * 60 * 1000)
        assert.strictEqual(ORDER_CREATE_LIMIT_PER_HOUR, 5)
    })

    it('reuses the recent order for a second create inside the window: one external create, one insert', async () => {
        const fx = makeCreateOnce()
        const first = await fx.createOrder()
        assert.strictEqual(first.status, 200)
        assert.strictEqual(first.body.deduped, undefined)
        const second = await fx.createOrder()
        assert.strictEqual(second.status, 200)
        assert.strictEqual(second.body.deduped, true)
        assert.strictEqual(second.body.orderId, first.body.orderId)
        assert.strictEqual(fx.calls.external, 1, 'no second Razorpay order is created')
        assert.strictEqual(fx.calls.inserts.length, 1, 'no second pending order is stored')
        assert.strictEqual(fx.rows.length, 1)
    })

    it('window boundary: a row exactly at the window edge is reused; 1ms older creates fresh', async () => {
        const now = new Date('2026-12-12T12:00:00.000Z')
        const atEdge = makeCreateOnce([
            { email: 'ada@example.com', plan: 'verified', status: 'created', createdAt: new Date(now.getTime() - ORDER_DEDUPE_WINDOW_MS), orderId: 'order_edge', amount: 299900, currency: 'INR' },
        ], { now })
        const reused = await atEdge.createOrder()
        assert.strictEqual(reused.body.deduped, true)
        assert.strictEqual(reused.body.orderId, 'order_edge')
        assert.strictEqual(atEdge.calls.external, 0)

        const pastEdge = makeCreateOnce([
            { email: 'ada@example.com', plan: 'verified', status: 'created', createdAt: new Date(now.getTime() - ORDER_DEDUPE_WINDOW_MS - 1), orderId: 'order_old', amount: 299900, currency: 'INR' },
        ], { now })
        const fresh = await pastEdge.createOrder()
        assert.strictEqual(fresh.body.deduped, undefined)
        assert.strictEqual(pastEdge.calls.external, 1)
    })

    it('limit boundary: the 5th create in the hour proceeds, the 6th is 429 with no external call', async () => {
        const now = new Date('2026-12-12T12:00:00.000Z')
        const seed = (n: number): FakeCreateRow[] =>
            Array.from({ length: n }, (_, i) => ({
                email: 'ada@example.com', plan: 'pro', status: 'created',
                createdAt: new Date(now.getTime() - 30 * 60 * 1000 + i * 1000), subscriptionId: `sub_seed_${i}`,
            }))
        const under = makeCreateOnce(seed(4), { now })
        const fifth = await under.createOrder()
        assert.strictEqual(fifth.status, 200, 'four prior creates in the hour: the fifth proceeds')

        const at = makeCreateOnce(seed(5), { now })
        const sixth = await at.createOrder()
        assert.strictEqual(sixth.status, 429)
        assert.strictEqual(sixth.body.error, 'rate_limited')
        assert.strictEqual(at.calls.external, 0, 'a limited create never reaches Razorpay')
        assert.strictEqual(at.calls.inserts.length, 0)
    })

    it('race: two concurrent same-email creates store one order and agree on its id', async () => {
        const fx = makeCreateOnce([], { delayInsert: true })
        const [a, b] = await Promise.all([fx.createOrder(), fx.createOrder()])
        assert.strictEqual(a.status, 200)
        assert.strictEqual(b.status, 200)
        assert.strictEqual(a.body.orderId, b.body.orderId)
        assert.strictEqual(fx.rows.length, 1, 'the dedupeKey fence stores exactly one pending order')
        assert.strictEqual([a, b].filter((r) => r.body.deduped === true).length, 1, 'exactly one caller is the deduped loser')
    })

    it('unconfigured payments still answer 503 before any dedupe or DB work (both create routes)', async () => {
        await withPaymentsEnv({ CHECKOUT_OPEN: 'true', RAZORPAY_KEY_ID: undefined, RAZORPAY_KEY_SECRET: undefined }, async () => {
            const order = await paymentsRouter.request('/payments/create-order', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: 'ada@example.com', plan: 'verified' }),
            })
            assert.strictEqual(order.status, 503)
            assert.deepStrictEqual(await order.json(), { error: 'payments_not_configured' })
            const sub = await paymentsRouter.request('/payments/create-subscription', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: 'ada@example.com', plan: 'pro' }),
            })
            assert.strictEqual(sub.status, 503)
            assert.deepStrictEqual(await sub.json(), { error: 'payments_not_configured' })
        })
    })
})

describe('only rupees are taken', () => {
    it('refuses an order or a subscription asked for in another currency', async () => {
        await withPaymentsEnv({ CHECKOUT_OPEN: 'true' }, async () => {
            for (const [path, plan] of [['create-order', 'verified'], ['create-subscription', 'pro']]) {
                for (const currency of ['USD', 'EUR', 'inr ', 5, null]) {
                    const res = await paymentsRouter.request(`/payments/${path}`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ email: 'ada@example.com', plan, currency }),
                    })
                    assert.strictEqual(res.status, 400, `${path} ${currency}`)
                    assert.deepStrictEqual(await res.json(), { error: 'currency_not_supported' })
                }
            }
        })
    })
})

describe('interrupted event work and live refund decisions', () => {
    it('a young working event asks Razorpay to retry instead of saying deduped', async () => {
        const { effects } = makeEffects()
        effects.recordPaymentEvent = async () => { throw new PaymentEventBusyError() }
        const res = await processWebhook({
            rawBody: capturedRaw, signature: capturedSig, eventId: 'evt_working', secret: WEBHOOK_SECRET, effects,
        })
        assert.strictEqual(res.status, 503)
        assert.strictEqual(res.body.error, 'payment_event_working')

        const order = { ...storedVerified, orderId: 'order_CHEAP', amount: 99900 }
        const signature = crypto.createHmac('sha256', CONFIRM_SECRET).update('order_CHEAP|pay_CHEAP1').digest('hex')
        const verify = await runVerifyPayment({
            orderId: 'order_CHEAP', paymentId: 'pay_CHEAP1', signature,
            requestedEmail: 'buyer@example.com', requestedPlan: 'verified', secret: CONFIRM_SECRET,
            effects: {
                connectDb: async () => undefined,
                findPaymentOrder: async () => order,
                findSubscription: async () => null,
                fetchPayment: async () => ({
                    id: 'pay_CHEAP1', order_id: 'order_CHEAP', status: 'captured', amount: 99900, currency: 'INR',
                }),
                recordPaymentEvent: effects.recordPaymentEvent,
                deletePaymentEvent: async () => undefined,
                grantEntitlement: async () => { assert.fail('a busy key must not grant') },
                logWarn: () => undefined,
            },
        })
        assert.strictEqual(verify.status, 503)
    })

    it('a stale partial payment body cannot defeat a full refund proven by the live payment', async () => {
        const finished: unknown[] = []
        const { effects, revokes } = revokeEffects(undefined, {
            fetchPayment: async () => ({
                id: 'pay_TEAM1', status: 'refunded', amount: 149900, amount_refunded: 149900, refund_status: 'full',
            }),
            finishRefund: async (input) => { finished.push(input); return true },
        })
        const stalePartial = {
            refund: fullRefundPayload.refund,
            payment: { entity: { id: 'pay_TEAM1', amount: 149900, amount_refunded: 0, status: 'captured' } },
        }
        const { raw, sig } = signedEvent('refund.processed', stalePartial)
        const res = await processWebhook({ rawBody: raw, signature: sig, eventId: 'evt_live_full', secret: WEBHOOK_SECRET, effects })
        assert.strictEqual(res.status, 200)
        assert.deepStrictEqual(finished, [{ paymentId: 'pay_TEAM1', refundId: 'rfnd_TEAM1', amount: 149900 }])
        assert.strictEqual(revokes.length, 0, 'the finisher owns row, claim, tier and letter together')
    })

    it('a missing live payment is retried, not silently treated as a partial refund', async () => {
        const { effects } = revokeEffects(undefined, { fetchPayment: async () => null })
        const { raw, sig } = signedEvent('refund.processed', fullRefundPayload)
        await assert.rejects(processWebhook({ rawBody: raw, signature: sig, eventId: 'evt_live_missing', secret: WEBHOOK_SECRET, effects }), /could not be read/)
    })

    it('the stored order grants even when neither the payment nor its notes carries an email', async () => {
        const { calls } = await runWith('payment.captured', { email: undefined, notes: undefined })
        assert.strictEqual(calls.grant.length, 1)
        assert.strictEqual((calls.grant[0] as { email: string }).email, 'buyer@example.com')
    })
})
