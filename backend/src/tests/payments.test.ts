import { describe, it } from 'node:test'
import assert from 'node:assert'
import crypto from 'node:crypto'
import { processWebhook, verifyOrderSignature, verifyWebhookSignature, type WebhookEffects } from '../routes/payments'
import { grantEntitlementWithStore, resolveEffectiveTier, type EntitlementStore } from '../utils/entitlements'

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
        // Sponsor captures must never grant or overwrite subscriber entitlements.
        assert.strictEqual(calls.grant.length, 0)
        assert.strictEqual(calls.connects, 1)
    })

    it('skips grantEntitlement when markSlotOrderPaid matches even without notes.slot', async () => {
        const noNoteRaw = JSON.stringify({
            event: 'payment.captured',
            payload: {
                payment: {
                    entity: {
                        id: 'pay_SPON_NONOTE',
                        order_id: 'spon_ORDER_NONOTE',
                        email: 'pro-subscriber@example.com',
                        amount: 250000,
                        currency: 'INR'
                    }
                }
            }
        })
        const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(noNoteRaw).digest('hex')
        const { effects, calls } = makeEffects()
        const res = await processWebhook({
            rawBody: noNoteRaw,
            signature: sig,
            eventId: 'evt_spon_nonote',
            secret: WEBHOOK_SECRET,
            effects
        })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(calls.flip.length, 1)
        assert.strictEqual(calls.grant.length, 0)
    })

    it('grants verified entitlement on non-sponsor payment.captured when markSlotOrderPaid does not match', async () => {
        const verifiedRaw = JSON.stringify({
            event: 'payment.captured',
            payload: {
                payment: {
                    entity: {
                        id: 'pay_VRF1',
                        order_id: 'order_VRF1',
                        email: 'maker@example.com',
                        amount: 99900,
                        currency: 'INR',
                        notes: { email: 'maker@example.com', plan: 'verified' }
                    }
                }
            }
        })
        const sig = crypto.createHmac('sha256', WEBHOOK_SECRET).update(verifiedRaw).digest('hex')
        const { effects, calls } = makeEffects()
        effects.markSlotOrderPaid = async (input) => {
            calls.flip.push(input)
            return false
        }
        const res = await processWebhook({
            rawBody: verifiedRaw,
            signature: sig,
            eventId: 'evt_vrf_1',
            secret: WEBHOOK_SECRET,
            effects
        })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(calls.flip.length, 1)
        assert.strictEqual(calls.grant.length, 1)
        assert.deepStrictEqual(calls.grant[0], {
            email: 'maker@example.com',
            tier: 'verified',
            razorpayPaymentId: 'pay_VRF1',
            razorpayOrderId: 'order_VRF1'
        })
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
        // Sponsor captures never touch entitlements on replay either.
        assert.strictEqual(second.calls.grant.length, 0)
    })
})

describe('monotonic entitlement tier precedence (team > pro > verified)', () => {
    function fakeEntitlementStore(initial: { tier: string; status: string } | null) {
        let current = initial ? { ...initial } : null
        let writes = 0
        const store: EntitlementStore = {
            findOne: async () => current,
            updateOne: async (_filter, update) => {
                writes += 1
                const set = update.$set as { tier: string; status: string }
                current = { tier: set.tier, status: set.status }
                return { matchedCount: 1 }
            }
        }
        return {
            store,
            getCurrent: () => current,
            getWrites: () => writes
        }
    }

    it('never downgrades an active pro subscriber to verified', async () => {
        const { store, getCurrent, getWrites } = fakeEntitlementStore({ tier: 'pro', status: 'active' })
        const res = await grantEntitlementWithStore(store, {
            email: 'Pro@Example.com',
            tier: 'verified',
            razorpayPaymentId: 'pay_1'
        })
        assert.deepStrictEqual(res, { tier: 'pro', downgradedPrevented: true })
        assert.strictEqual(getCurrent()?.tier, 'pro')
        assert.strictEqual(getWrites(), 0)
    })

    it('never downgrades an active team subscriber to verified or pro', async () => {
        const { store, getCurrent, getWrites } = fakeEntitlementStore({ tier: 'team', status: 'active' })
        const res1 = await grantEntitlementWithStore(store, { email: 'team@example.com', tier: 'verified' })
        const res2 = await grantEntitlementWithStore(store, { email: 'team@example.com', tier: 'pro' })
        assert.deepStrictEqual(res1, { tier: 'team', downgradedPrevented: true })
        assert.deepStrictEqual(res2, { tier: 'team', downgradedPrevented: true })
        assert.strictEqual(getCurrent()?.tier, 'team')
        assert.strictEqual(getWrites(), 0)
    })

    it('allows upgrades along verified -> pro -> team', async () => {
        const { store, getCurrent, getWrites } = fakeEntitlementStore({ tier: 'verified', status: 'active' })
        const upPro = await grantEntitlementWithStore(store, { email: 'maker@example.com', tier: 'pro' })
        assert.deepStrictEqual(upPro, { tier: 'pro', downgradedPrevented: false })
        assert.strictEqual(getCurrent()?.tier, 'pro')

        const upTeam = await grantEntitlementWithStore(store, { email: 'maker@example.com', tier: 'team' })
        assert.deepStrictEqual(upTeam, { tier: 'team', downgradedPrevented: false })
        assert.strictEqual(getCurrent()?.tier, 'team')
        assert.strictEqual(getWrites(), 2)
    })

    it('resolves incoming tier when no active entitlement exists', () => {
        assert.strictEqual(resolveEffectiveTier(null, 'verified'), 'verified')
        assert.strictEqual(resolveEffectiveTier({ tier: 'team', status: 'canceled' }, 'verified'), 'verified')
    })
})
