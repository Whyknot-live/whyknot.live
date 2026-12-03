import { describe, it } from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import paymentsRouter, { processVerify, processWebhook, verifyOrderSignature, verifyWebhookSignature, type VerifyRequestBody, type WebhookEffects } from '../routes/payments'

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
        findPaymentOrder: async () => null,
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

function signedPaymentWebhook(input: {
    event?: string
    payment: Record<string, unknown>
    eventId?: string
}) {
    const rawBody = JSON.stringify({
        event: input.event ?? 'payment.captured',
        payload: { payment: { entity: input.payment } }
    })
    return {
        rawBody,
        signature: crypto.createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex'),
        eventId: input.eventId ?? `evt_${String(input.payment.id ?? 'unknown')}`
    }
}

function effectsWithStoredOrder(storedOrder: { amount: number; currency: string } | null) {
    const made = makeEffects()
    const effects = {
        ...made.effects,
        findPaymentOrder: async () => storedOrder
    }
    return { effects, calls: made.calls }
}

describe('webhook refund bar for verified entitlements', () => {
    const basePayment = {
        id: 'pay_BAR1',
        order_id: 'order_BAR1',
        email: 'buyer@example.com',
        amount: 99900,
        currency: 'INR',
        amount_refunded: 0,
        status: 'captured',
        notes: { email: 'buyer@example.com' }
    }
    const storedOrder = { amount: 99900, currency: 'INR', email: 'buyer@example.com' }

    async function runBarCase(payment: Record<string, unknown>, stored: { amount: number; currency: string; email?: string } | null = storedOrder) {
        const hook = signedPaymentWebhook({ payment })
        const { effects, calls } = effectsWithStoredOrder(stored)
        const res = await processWebhook({ ...hook, secret: WEBHOOK_SECRET, effects })
        assert.strictEqual(res.status, 200)
        return calls
    }

    it('grants a captured payment only when nothing is refunded and the stored order matches', async () => {
        const calls = await runBarCase(basePayment)
        assert.strictEqual(calls.grant.length, 1)
    })



    it('grants to the server-created order email rather than checkout-supplied payment email', async () => {
        const calls = await runBarCase({ ...basePayment, email: 'attacker@example.com', notes: { email: 'attacker@example.com' } })
        assert.strictEqual(calls.grant.length, 1)
        assert.strictEqual((calls.grant[0] as { email?: string }).email, 'buyer@example.com')
    })

    it('never grants a partly refunded payment (negative control)', async () => {
        const calls = await runBarCase({ ...basePayment, amount_refunded: 100 })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('never grants an uncaptured payment (negative control)', async () => {
        const calls = await runBarCase({ ...basePayment, status: 'authorized' })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('never grants when the amount differs from the stored order (negative control)', async () => {
        const calls = await runBarCase({ ...basePayment, amount: 99800 })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('never grants when the currency differs from the stored order (negative control)', async () => {
        const calls = await runBarCase({ ...basePayment, currency: 'USD' })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('never grants when no stored verified order exists for the payment order', async () => {
        const calls = await runBarCase(basePayment, null)
        assert.strictEqual(calls.grant.length, 0)
    })
})

describe('verify path refund bar for verified entitlements', () => {
    const secret = 'verify_secret_test'
    const orderId = 'order_VERIFY1'
    const paymentId = 'pay_VERIFY1'
    const signature = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex')
    const validBody = {
        email: 'buyer@example.com',
        plan: 'verified' as const,
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        razorpay_signature: signature
    }
    const capturedPayment = {
        id: paymentId,
        order_id: orderId,
        amount: 99900,
        currency: 'INR',
        amount_refunded: 0,
        status: 'captured'
    }
    const storedOrder = { amount: 99900, currency: 'INR', email: 'buyer@example.com' }

    function makeVerifyEffects(payment: Record<string, unknown> | null, stored: { amount: number; currency: string; email?: string } | null = storedOrder) {
        const calls = { grant: [] as unknown[], fetchPayment: 0, findOrder: 0, findSubscription: 0, record: 0, deleted: [] as string[] }
        const effects = {
            fetchPayment: async () => {
                calls.fetchPayment += 1
                return payment
            },
            findPaymentOrder: async () => {
                calls.findOrder += 1
                return stored
            },
            findSubscription: async () => {
                calls.findSubscription += 1
                return { email: 'buyer@example.com', plan: 'pro' as const }
            },
            connectDb: async () => undefined,
            recordPaymentEvent: async () => {
                calls.record += 1
                return true
            },
            grantEntitlement: async (input: unknown) => {
                calls.grant.push(input)
            },
            deletePaymentEvent: async (key: string) => {
                calls.deleted.push(key)
            },
            logWarn: () => undefined
        }
        return { effects, calls }
    }

    async function runVerifyCase(payment: Record<string, unknown> | null, stored: { amount: number; currency: string; email?: string } | null = storedOrder, body: VerifyRequestBody = validBody) {
        const { effects, calls } = makeVerifyEffects(payment, stored)
        const res = await processVerify({ body, secret, effects })
        return { res, calls }
    }

    it('verifies a captured payment only when nothing is refunded and the stored order matches', async () => {
        const { res, calls } = await runVerifyCase(capturedPayment)
        assert.strictEqual(res.status, 200)
        assert.strictEqual(calls.grant.length, 1)
    })

    it('never verifies a fully refunded payment (negative control)', async () => {
        const { res, calls } = await runVerifyCase({ ...capturedPayment, amount_refunded: 99900, status: 'refunded' })
        assert.strictEqual(res.status, 400)
        assert.strictEqual(calls.grant.length, 0)
    })

    it('never verifies a partly refunded payment (negative control)', async () => {
        const { res, calls } = await runVerifyCase({ ...capturedPayment, amount_refunded: 100 })
        assert.strictEqual(res.status, 400)
        assert.strictEqual(calls.grant.length, 0)
    })

    it('never verifies an uncaptured payment (negative control)', async () => {
        const { res, calls } = await runVerifyCase({ ...capturedPayment, status: 'authorized' })
        assert.strictEqual(res.status, 400)
        assert.strictEqual(calls.grant.length, 0)
    })

    it('never verifies when the amount differs from the stored order (negative control)', async () => {
        const { res, calls } = await runVerifyCase({ ...capturedPayment, amount: 99800 })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'amount_mismatch' })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('never verifies when the currency differs from the stored order (negative control)', async () => {
        const { res, calls } = await runVerifyCase({ ...capturedPayment, currency: 'USD' })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'currency_mismatch' })
        assert.strictEqual(calls.grant.length, 0)
    })


    it('never verifies into a different email than the server-created order (negative control)', async () => {
        const body = { ...validBody, email: 'attacker@example.com' }
        const { res, calls } = await runVerifyCase(capturedPayment, storedOrder, body)
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'email_mismatch' })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('rejects a mixed order and subscription reference before provider or database work (negative control)', async () => {
        const mixedBody = { ...validBody, razorpay_subscription_id: 'sub_MIXED1' }
        const { res, calls } = await runVerifyCase(capturedPayment, storedOrder, mixedBody)
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'mixed_payment_reference' })
        assert.strictEqual(calls.fetchPayment, 0)
        assert.strictEqual(calls.findOrder, 0)
        assert.strictEqual(calls.grant.length, 0)
    })

    it('rejects a subscription verify when the stored plan differs (negative control)', async () => {
        const subscriptionId = 'sub_PRO1'
        const subscriptionPaymentId = 'pay_SUB1'
        const body = {
            email: 'buyer@example.com',
            plan: 'team' as const,
            razorpay_payment_id: subscriptionPaymentId,
            razorpay_subscription_id: subscriptionId,
            razorpay_signature: crypto.createHmac('sha256', secret).update(`${subscriptionPaymentId}|${subscriptionId}`).digest('hex')
        }
        const payment = { id: subscriptionPaymentId, subscription_id: subscriptionId, amount: 49900, currency: 'INR', amount_refunded: 0, status: 'captured' }
        const { res, calls } = await runVerifyCase(payment, null, body)
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(res.body, { error: 'plan_mismatch' })
        assert.strictEqual(calls.grant.length, 0)
    })

    it('clears the verify dedupe key when the grant write fails', async () => {
        const { effects, calls } = makeVerifyEffects(capturedPayment)
        effects.grantEntitlement = async () => {
            throw new Error('mongo write failed')
        }
        await assert.rejects(processVerify({ body: validBody, secret, effects }), /mongo write failed/)
        assert.deepStrictEqual(calls.deleted, [`verify:${paymentId}`])
    })
})


describe('verify endpoint rate limit', () => {
    it('returns 429 after ten verify attempts in a minute (negative control)', async () => {
        const saved = { ...process.env }
        process.env.MONGODB_URI = 'mongodb://localhost:27017'
        process.env.MONGODB_DB = 'whyknot_test'
        process.env.ADMIN_PASSWORD_HASH = '$2b$12$' + 'a'.repeat(53)
        process.env.ADMIN_JWT_SECRET = 'test-secret-test-secret-test-secret'
        process.env.RAZORPAY_KEY_ID = 'rzp_test_dummy'
        process.env.RAZORPAY_KEY_SECRET = 'dummy_secret'
        try {
            let lastStatus = 0
            for (let i = 0; i < 11; i += 1) {
                const res = await paymentsRouter.request('/payments/verify', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: '{}'
                })
                lastStatus = res.status
            }
            assert.strictEqual(lastStatus, 429)
        } finally {
            for (const key of Object.keys(process.env)) {
                if (!(key in saved)) delete process.env[key]
            }
            Object.assign(process.env, saved)
        }
    })
})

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
        // A sponsor order is not a stored verified order, so it flips the slot
        // without buying the verified tier.
        assert.strictEqual(calls.grant.length, 0)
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

    it('never grants on a fully refunded captured payment (negative control)', async () => {
        const refundedRaw = JSON.stringify({
            event: 'payment.captured',
            payload: {
                payment: {
                    entity: {
                        id: 'pay_REFUNDED1',
                        order_id: 'order_REFUNDED1',
                        email: 'refund@example.com',
                        amount: 120000,
                        currency: 'INR',
                        amount_refunded: 120000,
                        status: 'captured',
                        notes: { email: 'refund@example.com' }
                    }
                }
            }
        })
        const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(refundedRaw).digest('hex')
        const { effects, calls } = makeEffects()
        const res = await processWebhook({
            rawBody: refundedRaw,
            signature: sig,
            eventId: 'evt_refunded_full',
            secret: WEBHOOK_SECRET,
            effects
        })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(calls.grant.length, 0)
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

    it('refuses an unsigned webhook in development unless explicitly enabled (negative control)', async () => {
        const saved = { ...process.env }
        process.env.MONGODB_URI = 'mongodb://localhost:27017'
        process.env.MONGODB_DB = 'whyknot_test'
        process.env.ADMIN_PASSWORD_HASH = '$2b$12$' + 'a'.repeat(53)
        process.env.ADMIN_JWT_SECRET = 'test-secret-test-secret-test-secret'
        process.env.NODE_ENV = 'development'
        delete process.env.RAZORPAY_WEBHOOK_SECRET
        delete process.env.RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS
        try {
            const res = await paymentsRouter.request('/payments/webhook', { method: 'POST', body: 'not json' })
            assert.strictEqual(res.status, 503)
            assert.deepStrictEqual(await res.json(), { error: 'webhook_not_configured' })
        } finally {
            for (const key of Object.keys(process.env)) {
                if (!(key in saved)) delete process.env[key]
            }
            Object.assign(process.env, saved)
        }
    })

    it('accepts an unsigned development webhook only with the explicit escape hatch (control)', async () => {
        const saved = { ...process.env }
        process.env.MONGODB_URI = 'mongodb://localhost:27017'
        process.env.MONGODB_DB = 'whyknot_test'
        process.env.ADMIN_PASSWORD_HASH = '$2b$12$' + 'a'.repeat(53)
        process.env.ADMIN_JWT_SECRET = 'test-secret-test-secret-test-secret'
        process.env.NODE_ENV = 'development'
        process.env.RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS = '1'
        delete process.env.RAZORPAY_WEBHOOK_SECRET
        try {
            const res = await paymentsRouter.request('/payments/webhook', { method: 'POST', body: 'not json' })
            assert.strictEqual(res.status, 400)
            assert.deepStrictEqual(await res.json(), { error: 'invalid_json' })
        } finally {
            for (const key of Object.keys(process.env)) {
                if (!(key in saved)) delete process.env[key]
            }
            Object.assign(process.env, saved)
        }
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
        // The sponsor payment still does not grant a verified entitlement.
        assert.strictEqual(second.calls.grant.length, 0)
    })
})
