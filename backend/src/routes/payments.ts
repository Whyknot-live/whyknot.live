import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import crypto from 'node:crypto'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { getRazorpay, getSubscriptionPlanId, isPaymentsConfigured, PLANS } from '../utils/razorpay'
import { deletePaymentEvent, grantEntitlement, getEntitlement, recordPaymentEvent } from '../utils/entitlements'
import { markSponsorOrderPaid, type SlotOrderDoc } from './sponsor'
import { rateLimitMiddleware } from '../middleware/security'
import { apiLogger } from '../utils/logger'

const router = new Hono()

router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

const emailSchema = z.string().email().max(254)

function timingSafeEqualHex(a: string, b: string): boolean {
    const ba = Buffer.from(a, 'utf8')
    const bb = Buffer.from(b, 'utf8')
    if (ba.length !== bb.length) return false
    return crypto.timingSafeEqual(ba, bb)
}

export function verifyOrderSignature(orderId: string, paymentId: string, signature: string, secret: string): boolean {
    const expected = crypto.createHmac('sha256', secret).update(`${orderId}|${paymentId}`).digest('hex')
    return timingSafeEqualHex(expected, signature)
}

export function verifyWebhookSignature(rawBody: string, signature: string, secret: string): boolean {
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex')
    return timingSafeEqualHex(expected, signature)
}

// Public config — keyId only, never the secret.
router.get('/payments/config', (c) => {
    const env = validateEnv()
    return c.json({
        configured: isPaymentsConfigured(),
        keyId: env.RAZORPAY_KEY_ID ?? '',
        currency: env.RAZORPAY_CURRENCY ?? 'INR',
        verifiedAmountPaise: PLANS.verified.amountPaise,
        proPlanConfigured: Boolean(env.RAZORPAY_PLAN_PRO_ID),
        teamPlanConfigured: Boolean(env.RAZORPAY_PLAN_TEAM_ID)
    })
})

const createOrderSchema = z.object({
    email: emailSchema,
    plan: z.literal('verified')
})

router.post('/payments/create-order', async (c) => {
    if (!isPaymentsConfigured()) {
        return c.json({ error: 'payments_not_configured' }, 503)
    }
    const body = await c.req.json().catch(() => null)
    const parsed = createOrderSchema.safeParse(body)
    if (!parsed.success) {
        return c.json({ error: 'invalid_request' }, 400)
    }
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    try {
        const rzp = getRazorpay()
        const currency = env.RAZORPAY_CURRENCY ?? 'INR'
        const receipt = `vrf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const order = await (rzp.orders as any).create({
            amount: PLANS.verified.amountPaise,
            currency,
            receipt,
            notes: { email: parsed.data.email.toLowerCase(), plan: 'verified' }
        })
        const db = getDb()
        await db.collection('payment_orders').insertOne({
            orderId: order.id,
            email: parsed.data.email.toLowerCase(),
            plan: 'verified',
            amount: order.amount,
            currency: order.currency,
            status: 'created',
            createdAt: new Date()
        })
        return c.json({
            orderId: order.id,
            amount: order.amount,
            currency: order.currency,
            keyId: env.RAZORPAY_KEY_ID
        })
    } catch (err) {
        apiLogger.error('create-order failed', { error: err instanceof Error ? err.message : 'Unknown' })
        return c.json({ error: 'server_error' }, 500)
    }
})

const createSubSchema = z.object({
    email: emailSchema,
    plan: z.enum(['pro', 'team'])
})

router.post('/payments/create-subscription', async (c) => {
    if (!isPaymentsConfigured()) {
        return c.json({ error: 'payments_not_configured' }, 503)
    }
    const body = await c.req.json().catch(() => null)
    const parsed = createSubSchema.safeParse(body)
    if (!parsed.success) {
        return c.json({ error: 'invalid_request' }, 400)
    }
    const planId = getSubscriptionPlanId(parsed.data.plan)
    if (!planId) {
        return c.json({ error: 'subscription_plan_not_configured' }, 501)
    }
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    try {
        const rzp = getRazorpay()
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const sub = await (rzp.subscriptions as any).create({
            plan_id: planId,
            customer_notify: 1,
            notes: { email: parsed.data.email.toLowerCase(), plan: parsed.data.plan }
        })
        const db = getDb()
        await db.collection('subscriptions').insertOne({
            subscriptionId: sub.id,
            email: parsed.data.email.toLowerCase(),
            plan: parsed.data.plan,
            status: sub.status ?? 'created',
            createdAt: new Date()
        })
        return c.json({ subscriptionId: sub.id, keyId: env.RAZORPAY_KEY_ID })
    } catch (err) {
        apiLogger.error('create-subscription failed', { error: err instanceof Error ? err.message : 'Unknown' })
        return c.json({ error: 'server_error' }, 500)
    }
})

const verifySchema = z.object({
    email: emailSchema,
    plan: z.enum(['verified', 'pro', 'team']),
    razorpay_order_id: z.string().min(1).optional(),
    razorpay_payment_id: z.string().min(1),
    razorpay_signature: z.string().min(1),
    razorpay_subscription_id: z.string().min(1).optional()
})

// What the browser confirm path needs from the world. Injected so the grant decision is proved
// without a Mongo or Razorpay connection, and so the same bar as the webhook is applied.
export type VerifyEffects = {
    connectDb: () => Promise<unknown>
    findPaymentOrder: (orderId: string) => Promise<StoredPaymentOrder | null>
    findSubscription: (subscriptionId: string) => Promise<StoredSubscription | null>
    fetchPayment: (paymentId: string) => Promise<RazorpayPayment | null>
    recordPaymentEvent: (input: {
        eventId?: string
        paymentId: string
        orderId?: string
        subscriptionId?: string
        type: string
        status?: string
        raw: unknown
    }) => Promise<boolean>
    // Removes the dedupe key a failed grant committed, so the client's retry can grant. The
    // webhook has the same effect for the same reason (see processWebhook).
    deletePaymentEvent: (key: string) => Promise<unknown>
    grantEntitlement: (input: {
        email: string
        tier: 'verified' | 'pro' | 'team'
        razorpayPaymentId?: string
        razorpayOrderId?: string
        razorpaySubscriptionId?: string
    }) => Promise<unknown>
    logWarn: (message: string, meta?: Record<string, unknown>) => void
}

export type VerifyInput = {
    orderId?: string
    subscriptionId?: string
    paymentId: string
    signature: string
    requestedEmail: string
    requestedPlan: 'verified' | 'pro' | 'team'
    secret: string
    effects: VerifyEffects
}

export type VerifyResult = { status: 400 | 500 | 503 | 200; body: Record<string, unknown> }

export type RazorpayPayment = {
    id?: string
    order_id?: string
    subscription_id?: string
    status?: string
    amount?: number
    currency?: string
    amount_refunded?: number
    refund_status?: string | null
}

export type StoredSubscription = {
    subscriptionId: string
    email: string
    plan: 'pro' | 'team'
}

/**
 * The one key that decides whether a payment has already granted a tier. The browser confirm path
 * and the webhook both claim it before granting, so one payment id yields at most one
 * grantEntitlement call whichever caller arrives first. A caller with no payment id falls back to
 * its own event key: there is no money record to join on.
 */
function paymentGrantKey(paymentId: string | undefined, fallback: string): string {
    return `grant:${paymentId ?? fallback}`
}

/**
 * The browser confirm path. Before this, the route trusted `plan` and `email` from the body once
 * the HMAC matched, and only looked the order up for `plan === 'verified'`, so one valid signature
 * for the cheapest order bought any tier for any address. The grant now comes from the stored
 * order: it must exist, match the requested plan and address, and its Razorpay payment must be
 * captured with nothing refunded and the amount and currency the order was created for. Refusals
 * name the reason and carry no address.
 */
export async function processVerifyPayment(input: VerifyInput): Promise<VerifyResult> {
    const { orderId, subscriptionId, paymentId, signature, requestedEmail, requestedPlan, secret, effects } = input
    const hasOrder = Boolean(orderId)
    const hasSubscription = Boolean(subscriptionId)
    const referenceMatchesPlan =
        (requestedPlan === 'verified' && hasOrder && !hasSubscription) ||
        (requestedPlan !== 'verified' && hasSubscription && !hasOrder)
    if (!referenceMatchesPlan) {
        effects.logWarn('payment verify mixed reference', { orderId, subscriptionId, paymentId })
        return { status: 400, body: { error: 'mixed_payment_reference' } }
    }
    // Per Razorpay docs (Integration Steps → Verify Payment Signature):
    // HMAC-SHA256(order_id|payment_id, key_secret). A subscription charge signs
    // payment_id|subscription_id instead.
    let ok = false
    if (orderId) {
        ok = verifyOrderSignature(orderId, paymentId, signature, secret)
    } else if (subscriptionId) {
        const expected = crypto.createHmac('sha256', secret).update(`${paymentId}|${subscriptionId}`).digest('hex')
        ok = timingSafeEqualHex(expected, signature)
    }
    if (!ok) {
        effects.logWarn('payment verify signature mismatch', { orderId, paymentId })
        return { status: 400, body: { error: 'invalid_signature' } }
    }
    await effects.connectDb()
    let grantEmail: string
    let grantTier: 'verified' | 'pro' | 'team'
    // One read of the stored order, used twice: it decides the grant, then the amount and currency
    // the payment must match. Two reads could see two different snapshots of the same row.
    let storedOrder: StoredPaymentOrder | null = null
    if (orderId) {
        storedOrder = await effects.findPaymentOrder(orderId)
        if (!storedOrder) {
            effects.logWarn('payment verify order not found', { orderId, paymentId })
            return { status: 400, body: { error: 'order_not_found' } }
        }
        if (storedOrder.plan !== requestedPlan || storedOrder.email.toLowerCase() !== requestedEmail.toLowerCase()) {
            effects.logWarn('payment verify order mismatch', { orderId, paymentId })
            return { status: 400, body: { error: 'order_mismatch' } }
        }
        grantEmail = storedOrder.email
        grantTier = storedOrder.plan
    } else if (subscriptionId) {
        const stored = await effects.findSubscription(subscriptionId)
        if (!stored) {
            effects.logWarn('payment verify subscription not found', { subscriptionId, paymentId })
            return { status: 400, body: { error: 'subscription_not_found' } }
        }
        if (stored.plan !== requestedPlan || stored.email.toLowerCase() !== requestedEmail.toLowerCase()) {
            effects.logWarn('payment verify subscription mismatch', { subscriptionId, paymentId })
            return { status: 400, body: { error: 'subscription_mismatch' } }
        }
        grantEmail = stored.email
        grantTier = stored.plan
    } else {
        return { status: 400, body: { error: 'invalid_request' } }
    }
    // The webhook bar, applied before the grant: captured, nothing refunded, amount and currency
    // the order was created for. A payment that is not the stored order's buys nothing.
    let payment: RazorpayPayment | null
    try {
        payment = await effects.fetchPayment(paymentId)
    } catch (err) {
        effects.logWarn('payment verify payment fetch failed', { error: err instanceof Error ? err.message : 'Unknown' })
        return { status: 500, body: { error: 'server_error' } }
    }
    if (!payment || payment.id !== paymentId) {
        effects.logWarn('payment verify payment fetch mismatch', { paymentId })
        return { status: 400, body: { error: 'payment_not_found' } }
    }
    if (orderId && payment.order_id !== orderId) {
        effects.logWarn('payment verify payment belongs to another order', { orderId, paymentId })
        return { status: 400, body: { error: 'payment_reference_mismatch' } }
    }
    if (subscriptionId && payment.subscription_id && payment.subscription_id !== subscriptionId) {
        effects.logWarn('payment verify payment belongs to another subscription', { subscriptionId, paymentId })
        return { status: 400, body: { error: 'payment_reference_mismatch' } }
    }
    if (payment?.status !== 'captured') {
        effects.logWarn('payment_not_captured', { paymentId, orderId, status: payment?.status })
        return { status: 400, body: { error: 'payment_not_captured' } }
    }
    if ((payment.amount_refunded ?? 0) > 0 || payment.refund_status) {
        effects.logWarn('payment_refunded', {
            paymentId,
            orderId,
            amountRefunded: payment.amount_refunded,
            refundStatus: payment.refund_status
        })
        return { status: 400, body: { error: 'payment_refunded' } }
    }
    if (orderId && storedOrder) {
        // Defence in depth: Razorpay always sends both, but a missing field must refuse, never
        // skip the match and grant.
        if (payment.amount !== storedOrder.amount) {
            effects.logWarn('payment_amount_mismatch', { paymentId, orderId })
            return { status: 400, body: { error: 'amount_mismatch' } }
        }
        if (payment.currency !== storedOrder.currency) {
            effects.logWarn('payment_currency_mismatch', { paymentId, orderId })
            return { status: 400, body: { error: 'currency_mismatch' } }
        }
    }
    // One dedupe key for this payment's confirm, written before the grant and removed if the
    // grant fails. It is money-scoped, not caller-scoped, so the webhook's claim of the same
    // payment cannot grant a second time. `verify:<paymentId>` mirrors what recordPaymentEvent
    // derives on its own.
    const eventKey = paymentGrantKey(paymentId, `verify:${paymentId}`)
    const isNew = await effects.recordPaymentEvent({
        eventId: eventKey,
        paymentId,
        orderId,
        subscriptionId,
        type: 'verify',
        status: 'verified',
        // Never the address: the stored record is the only copy that matters.
        raw: { orderId, subscriptionId }
    })
    if (isNew) {
        try {
            await effects.grantEntitlement({
                email: grantEmail,
                tier: grantTier,
                razorpayPaymentId: paymentId,
                razorpayOrderId: orderId,
                razorpaySubscriptionId: subscriptionId
            })
        } catch (err) {
            // The key was committed before the grant. Left in place, every retry would dedupe
            // past the failure and answer 200 {"ok":true} while the customer holds nothing.
            // Unpublish it so the retry grants; cleanup is best-effort, the failure still surfaces.
            try {
                await effects.deletePaymentEvent(eventKey)
            } catch {
                effects.logWarn('payment verify dedupe key cleanup failed', { paymentId, orderId })
            }
            throw err
        }
    }
    // A replay (double click, retried request) confirms again and grants once.
    return { status: 200, body: { ok: true } }
}

router.post('/payments/verify', rateLimitMiddleware({ maxRequests: 10, windowSeconds: 60, keyPrefix: 'payments-verify' }), async (c) => {
    if (!isPaymentsConfigured()) {
        return c.json({ error: 'payments_not_configured' }, 503)
    }
    const body = await c.req.json().catch(() => null)
    const parsed = verifySchema.safeParse(body)
    if (!parsed.success) {
        return c.json({ error: 'invalid_request' }, 400)
    }
    const env = validateEnv()
    try {
        const result = await processVerifyPayment({
            orderId: parsed.data.razorpay_order_id,
            subscriptionId: parsed.data.razorpay_subscription_id,
            paymentId: parsed.data.razorpay_payment_id,
            signature: parsed.data.razorpay_signature,
            requestedEmail: parsed.data.email,
            requestedPlan: parsed.data.plan,
            secret: env.RAZORPAY_KEY_SECRET ?? '',
            effects: {
                connectDb: () => connectMongo(env.MONGODB_URI, env.MONGODB_DB),
                findPaymentOrder,
                findSubscription,
                fetchPayment: async (paymentId) => {
                    const rzp = getRazorpay()
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    return (await (rzp.payments as any).fetch(paymentId)) as RazorpayPayment
                },
                recordPaymentEvent,
                deletePaymentEvent,
                grantEntitlement,
                logWarn: (message, meta) => apiLogger.warn(message, meta)
            }
        })
        return c.json(result.body, result.status)
    } catch (err) {
        apiLogger.error('payment verify failed', { error: err instanceof Error ? err.message : 'Unknown' })
        return c.json({ error: 'server_error' }, 500)
    }
})

router.get('/payments/status', async (c) => {
    const email = c.req.query('email') ?? ''
    const parsed = emailSchema.safeParse(email)
    if (!parsed.success) {
        return c.json({ error: 'invalid_email' }, 400)
    }
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const ent = await getEntitlement(parsed.data)
    if (!ent) return c.json({ tier: null, status: 'none' })
    return c.json({ tier: ent.tier, status: ent.status, updatedAt: ent.updatedAt })
})

// Webhook — per Razorpay docs (Validate and Test Webhooks + Best Practices):
// - Read the RAW body for HMAC (never JSON.parse then re-stringify).
// - Verify X-Razorpay-Signature = HMAC-SHA256(rawBody, webhookSecret).
// - Fail closed: with no RAZORPAY_WEBHOOK_SECRET configured, an unsigned body is
//   refused outside development — this endpoint flips money (entitlements +
//   sponsor slot orders), so it must never process unverifiable input.
// - Idempotency via X-Razorpay-Event-Id header (at-least-once delivery).
// - Events may arrive out of order (authorized before captured); grant only on captured/order.paid.
// - Must return 2xx within 5s or Razorpay retries with backoff for 24h, then disables + emails alert.
// - If a side effect fails after the dedupe key was written, the key is removed
//   before the error returns so Razorpay's retry reprocesses instead of
//   deduping past the failure (both effects are idempotent).
// processWebhook() holds that exact flow with injected side effects so tests
// can prove the sponsor paid flip fires once on a valid captured event,
// never on a bad signature or an unverifiable body, without a Mongo/Razorpay
// connection.

type WebhookEventPayload = {
    payment?: {
        entity?: {
            id?: string
            order_id?: string
            email?: string
            // Signed payload fields read for the payment bar and the sponsor slot flip.
            amount?: number
            currency?: string
            status?: string
            amount_refunded?: number
            refund_status?: string | null
            notes?: Record<string, string>
        }
    }
    subscription?: { entity?: { id?: string; notes?: Record<string, string>; status?: string } }
}
type WebhookEvent = { event?: string; payload?: WebhookEventPayload }

export type StoredPaymentOrder = {
    orderId: string
    email: string
    plan: 'verified' | 'pro' | 'team'
    amount: number
    currency: string
}

export type WebhookEffects = {
    connectDb: () => Promise<unknown>
    recordPaymentEvent: (input: {
        eventId?: string
        paymentId?: string
        orderId?: string
        subscriptionId?: string
        type: string
        status?: string
        raw: unknown
    }) => Promise<boolean>
    // The order this payment was created for. The grant matches the captured
    // amount and currency against it; a missing lookup fails closed (no grant).
    findPaymentOrder?: (orderId: string) => Promise<StoredPaymentOrder | null>
    // The stored subscription a charge belongs to. The grant takes its plan, never a default and
    // never the payload's notes; a missing row fails closed (no grant).
    findSubscription: (subscriptionId: string) => Promise<StoredSubscription | null>
    grantEntitlement: (input: {
        email: string
        tier: 'verified' | 'pro' | 'team'
        razorpayPaymentId?: string
        razorpayOrderId?: string
        razorpaySubscriptionId?: string
    }) => Promise<unknown>
    // Marks the matching slot_orders row paid (no-op for entitlement orders).
    markSlotOrderPaid: (input: { orderId: string; amount?: number; currency?: string }) => Promise<unknown>
    // Removes the payment_events dedupe key so a redelivery reprocesses after a
    // failed side effect (idempotent effects make the replay safe).
    deletePaymentEvent: (key: string) => Promise<unknown>
    logWarn: (message: string, meta?: Record<string, unknown>) => void
}

export type WebhookResult = { status: 200 | 400 | 500 | 503; body: Record<string, unknown> }

export async function processWebhook(input: {
    rawBody: string
    signature: string
    eventId: string
    secret: string
    /** Only true in development (NODE_ENV); the sole path that may run unsigned. */
    allowUnsigned?: boolean
    effects: WebhookEffects
}): Promise<WebhookResult> {
    const { rawBody, signature, eventId, secret, allowUnsigned = false, effects } = input
    // Fail closed first: without a configured secret nothing can be verified, so
    // refuse (generic error, warn names the missing env var — never a secret).
    // Development keeps the unsigned bypass for local tests and the Razorpay CLI.
    if (!secret && !allowUnsigned) {
        effects.logWarn('webhook refused: RAZORPAY_WEBHOOK_SECRET is not configured (non-development runtime)')
        return { status: 503, body: { error: 'webhook_not_configured' } }
    }
    if (secret) {
        if (!signature || !verifyWebhookSignature(rawBody, signature, secret)) {
            effects.logWarn('webhook signature mismatch')
            return { status: 400, body: { error: 'invalid_signature' } }
        }
    } else {
        effects.logWarn('webhook received without configured secret (dev only)')
    }
    let evt: WebhookEvent
    try {
        evt = JSON.parse(rawBody)
    } catch {
        return { status: 400, body: { error: 'invalid_json' } }
    }
    await effects.connectDb()
    const event = evt.event ?? 'unknown'
    const payment = evt.payload?.payment?.entity
    const subscription = evt.payload?.subscription?.entity
    const paymentId = payment?.id
    const orderId = payment?.order_id
    const email: string | undefined =
        payment?.email ?? payment?.notes?.email ?? subscription?.notes?.email
    // One dedupe key, used both to record and (on a failed side effect) to clear.
    const dedupeKey = eventId || `${event}:${paymentId ?? subscription?.id ?? Date.now()}`
    // One money-scoped key decides the grant, shared with the browser confirm path, so a payment
    // the browser confirmed after this webhook (or before it) grants once in total.
    let claimedGrantKey: string | null = null
    const claimGrant = async (grantPaymentId: string | undefined): Promise<boolean> => {
        const key = paymentGrantKey(grantPaymentId, dedupeKey)
        const claimed = await effects.recordPaymentEvent({
            eventId: key,
            paymentId: grantPaymentId,
            orderId,
            subscriptionId: subscription?.id,
            type: 'grant',
            status: 'claimed',
            raw: { paymentId: grantPaymentId, orderId, subscriptionId: subscription?.id }
        })
        if (claimed) claimedGrantKey = key
        return claimed
    }
    const isNew = await effects.recordPaymentEvent({
        eventId: dedupeKey,
        paymentId,
        orderId,
        subscriptionId: subscription?.id,
        type: event,
        status: subscription?.status,
        raw: evt
    })
    if (!isNew) {
        return { status: 200, body: { ok: true, deduped: true } }
    }
    try {
        // The payment bar (Jay, 3 Dec 2026): grant only on a captured payment with
        // nothing refunded and the amount and currency the order was created for.
        // Every refusal is logged by name and returns 200, so Razorpay neither
        // retries nor reopens a settled refusal.
        const captured = payment?.status === 'captured'
        const refunded = (payment?.amount_refunded ?? 0) > 0 || Boolean(payment?.refund_status)
        const barOk = captured && !refunded
        const barRefusal = (): 'payment_not_captured' | 'payment_refunded' | null => {
            if (!captured) return 'payment_not_captured'
            if (refunded) return 'payment_refunded'
            return null
        }
        const warnBar = (reason: 'payment_not_captured' | 'payment_refunded') =>
            effects.logWarn(reason, {
                paymentId,
                orderId,
                status: payment?.status,
                amountRefunded: payment?.amount_refunded,
                refundStatus: payment?.refund_status
            })
        // payment.authorized arrives before payment.captured and may be out of order — log only.
        // Grant on capture / subscription charge. Never expose internals.
        if ((event === 'payment.captured' || event === 'order.paid') && email) {
            const reason = barRefusal()
            if (reason) {
                warnBar(reason)
            } else {
                const stored = orderId && effects.findPaymentOrder ? await effects.findPaymentOrder(orderId) : null
                if (!stored) {
                    // Sponsors pay into slot_orders, not payment_orders; the flip below
                    // still runs. An entitlement payment with no order buys nothing.
                    effects.logWarn('order_not_found', { paymentId, orderId })
                } else if (payment?.amount !== stored.amount) {
                    effects.logWarn('payment_amount_mismatch', { paymentId, orderId })
                } else if (payment?.currency !== stored.currency) {
                    effects.logWarn('payment_currency_mismatch', { paymentId, orderId })
                } else if (!(await claimGrant(paymentId))) {
                    // The other caller already granted this payment. Bookkeeping row only.
                    effects.logWarn('payment_grant_deduplicated', { paymentId, orderId })
                } else {
                    await effects.grantEntitlement({
                        email: stored.email,
                        tier: stored.plan,
                        razorpayPaymentId: paymentId,
                        razorpayOrderId: stored.orderId
                    })
                }
            }
        }
        if (event === 'subscription.charged' && email && subscription?.id) {
            const reason = barRefusal()
            if (reason) {
                warnBar(reason)
            } else {
                // The tier is the stored subscription's, not a default and not the payload's
                // notes: a team subscriber's charged event that carried no notes read as `pro`.
                const stored = await effects.findSubscription(subscription.id)
                if (!stored) {
                    effects.logWarn('subscription_not_found', { paymentId, subscriptionId: subscription.id })
                } else if (!(await claimGrant(paymentId))) {
                    effects.logWarn('payment_grant_deduplicated', { paymentId, subscriptionId: subscription.id })
                } else {
                    await effects.grantEntitlement({
                        email: stored.email,
                        tier: stored.plan,
                        razorpayPaymentId: paymentId,
                        razorpaySubscriptionId: subscription.id
                    })
                }
            }
        }
        // Sponsor inventory: the same captured payment flips slot_orders created -> paid
        // (idempotent inside), so /sponsor/metrics occupancy and revenue read real numbers.
        if (barOk && (event === 'payment.captured' || event === 'order.paid') && orderId) {
            await effects.markSlotOrderPaid({ orderId, amount: payment?.amount, currency: payment?.currency })
        }
    } catch (err) {
        // The dedupe keys were committed BEFORE the side effects, so returning the
        // error as-is would let Razorpay's retry hit the dedupe and skip the
        // effect forever (a paid slot stuck at 'created'). Remove both keys first:
        // redelivery then reprocesses, and both effects are idempotent
        // (grantEntitlement upserts, markSponsorOrderPaid only flips 'created').
        // Cleanup is best-effort: the original failure still surfaces as 500.
        try {
            await effects.deletePaymentEvent(dedupeKey)
        } catch {
            effects.logWarn('webhook dedupe key cleanup failed')
        }
        if (claimedGrantKey) {
            try {
                await effects.deletePaymentEvent(claimedGrantKey)
            } catch {
                effects.logWarn('webhook grant key cleanup failed')
            }
        }
        throw err
    }
    return { status: 200, body: { ok: true } }
}

/**
 * The stored order a payment was created for. The webhook grant matches the
 * captured amount and currency against this record; no record means no grant.
 */
async function findPaymentOrder(orderId: string): Promise<StoredPaymentOrder | null> {
    const doc = await getDb().collection('payment_orders').findOne({ orderId })
    if (!doc) return null
    const plan = doc.plan === 'team' ? 'team' : doc.plan === 'pro' ? 'pro' : 'verified'
    return {
        orderId: String(doc.orderId),
        email: String(doc.email),
        plan,
        amount: Number(doc.amount),
        currency: String(doc.currency)
    }
}

/**
 * The stored subscription a pro/team charge was created for. The confirm path grants what this
 * record says, never what the browser asked for.
 */
async function findSubscription(subscriptionId: string): Promise<StoredSubscription | null> {
    const doc = await getDb().collection('subscriptions').findOne({ subscriptionId })
    if (!doc) return null
    const plan = doc.plan === 'team' ? 'team' : 'pro'
    return {
        subscriptionId: String(doc.subscriptionId),
        email: String(doc.email),
        plan
    }
}

router.post('/payments/webhook', async (c) => {
    const env = validateEnv()
    const webhookSecret = env.RAZORPAY_WEBHOOK_SECRET ?? ''
    const raw = await c.req.text()
    const signature = c.req.header('x-razorpay-signature') ?? ''
    const eventId = c.req.header('x-razorpay-event-id') ?? ''
    try {
        const result = await processWebhook({
            rawBody: raw,
            signature,
            eventId,
            secret: webhookSecret,
            // Development may run unsigned only when the local escape hatch is
            // explicitly enabled; every other runtime refuses an unverifiable webhook.
            allowUnsigned: process.env.NODE_ENV === 'development' && env.RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS === '1',
            effects: {
                connectDb: () => connectMongo(env.MONGODB_URI, env.MONGODB_DB),
                recordPaymentEvent,
                findPaymentOrder,
                findSubscription,
                grantEntitlement,
                markSlotOrderPaid: (input) =>
                    markSponsorOrderPaid(getDb().collection<SlotOrderDoc>('slot_orders'), input),
                deletePaymentEvent,
                logWarn: (message, meta) => apiLogger.warn(message, meta)
            }
        })
        return c.json(result.body, result.status)
    } catch (err) {
        // Side effects failed after signature checks — generic client error, detail in logs only.
        apiLogger.error('webhook processing failed', { error: err instanceof Error ? err.message : 'Unknown' })
        return c.json({ error: 'server_error' }, 500)
    }
})

export default router
