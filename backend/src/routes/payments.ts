import { Hono, type Context } from 'hono'
import { isCheckoutOpen } from '../utils/checkout'
import { DEFAULT_CURRENCY, PRICES, asksForOtherCurrency, pricedCurrency } from '../utils/prices'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import crypto from 'node:crypto'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { getRazorpay, getSubscriptionPlanId, isPaymentsConfigured, planChargesOurPrice, PLANS } from '../utils/razorpay'
import { agreedTo } from '../utils/sale-words'
import { asPurchase, markPaid, saveConsent, type Purchase, type SalesDb } from '../utils/sales'
import { paidMail, sendSaleMail } from '../utils/sale-mails'

import {
    deletePaymentEvent,
    findEntitlementByPaymentId,
    grantEntitlement,
    getEntitlement,
    completePaymentEvent,
    PaymentEventBusyError,
    recordPaymentEvent,
    revokeEntitlement
} from '../utils/entitlements'
import { verifyAdminToken } from './admin'
import { markSponsorOrderPaid, type SlotOrderDoc } from './sponsor'
import { failRefund, finishRefund, refundSponsorConflict } from './refunds'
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
        currency: pricedCurrency(env.RAZORPAY_CURRENCY) ?? DEFAULT_CURRENCY,
        verifiedAmountPaise: PRICES[pricedCurrency(env.RAZORPAY_CURRENCY) ?? DEFAULT_CURRENCY].verified,
        proPlanConfigured: Boolean(env.RAZORPAY_PLAN_PRO_ID),
        teamPlanConfigured: Boolean(env.RAZORPAY_PLAN_TEAM_ID)
    })
})

// Gap 4 (money-gaps ruling, 12 Dec 2026): per-email recent-order dedupe + a stricter
// create limit, in force before payments are ever configured. The window mirrors the
// sponsor pending-hold (SLOT_PENDING_HOLD_MINUTES = 15): a checkout abandoned and
// retried inside 15 minutes resumes the same Razorpay order instead of minting a new
// pending row per call. The hourly cap (5/email across both create routes) sits far
// under the global 100/min/IP bound. Constants live here like the sponsor hold, not env.
export const ORDER_DEDUPE_WINDOW_MS = 15 * 60 * 1000
export const ORDER_CREATE_LIMIT_PER_HOUR = 5
export const ORDER_CREATE_LIMIT_WINDOW_MS = 60 * 60 * 1000

export type RecentCreateRow = {
    orderId?: string
    subscriptionId?: string
    amount?: number
    currency?: string
    status?: string
}

export type CreateOnceEffects<External, Doc> = {
    now: () => Date
    findRecent: (email: string, plan: string, since: Date) => Promise<RecentCreateRow | null>
    countRecentHour: (email: string, since: Date) => Promise<{ count: number; oldestCreatedAt?: Date | string | null }>
    createExternal: () => Promise<External>
    insertCreate: (doc: Doc) => Promise<void>
}

/**
 * One pending order per (email, plan) inside the dedupe window, fenced by the
 * dedupeKey unique index (mongo.ts, the votes/sponsor fence pattern): the loser of a
 * concurrent insert re-reads and returns the winner's order instead of a second row.
 * A reuse never reaches Razorpay and never counts against the hourly limit; a limited
 * caller gets the house 429 shape before any external create. Effects are injected so
 * the decision, boundary and race are proved against a fake store (house pattern).
 */
export async function createOnceIdempotent<External, Doc>(input: {
    email: string
    plan: string
    buildDoc: (external: External, dedupeKey: string, now: Date) => Doc
    externalBody: (external: External) => Record<string, unknown>
    existingBody: (existing: RecentCreateRow) => Record<string, unknown>
    effects: CreateOnceEffects<External, Doc>
}): Promise<{ status: 200 | 429; body: Record<string, unknown> }> {
    const { email, plan, buildDoc, externalBody, existingBody, effects } = input
    const now = effects.now()
    const since = new Date(now.getTime() - ORDER_DEDUPE_WINDOW_MS)
    const existing = await effects.findRecent(email, plan, since)
    if (existing) {
        return { status: 200, body: { ...existingBody(existing), deduped: true } }
    }
    const recent = await effects.countRecentHour(email, new Date(now.getTime() - ORDER_CREATE_LIMIT_WINDOW_MS))
    if (recent.count >= ORDER_CREATE_LIMIT_PER_HOUR) {
        const oldest = recent.oldestCreatedAt ? new Date(recent.oldestCreatedAt).getTime() : now.getTime()
        const retryAfter = Math.max(1, Math.ceil((oldest + ORDER_CREATE_LIMIT_WINDOW_MS - now.getTime()) / 1000))
        return {
            status: 429,
            body: { error: 'rate_limited', message: 'Too many requests, please try again later', retryAfter },
        }
    }
    const external = await effects.createExternal()
    const bucket = Math.floor(now.getTime() / ORDER_DEDUPE_WINDOW_MS)
    const dedupeKey = `${email}|${plan}|${bucket}`
    try {
        await effects.insertCreate(buildDoc(external, dedupeKey, now))
    } catch (err) {
        const code = err && typeof err === 'object' && 'code' in err ? (err as { code?: unknown }).code : undefined
        if (code !== 11000) throw err
        const raced = await effects.findRecent(email, plan, since)
        if (!raced) throw err
        return { status: 200, body: { ...existingBody(raced), deduped: true } }
    }
    return { status: 200, body: externalBody(external) }
}

/** Hourly create count for one email across both pending collections, plus the oldest row. */
async function countRecentCreatesHybrid(
    db: ReturnType<typeof getDb>,
    email: string,
    since: Date,
): Promise<{ count: number; oldestCreatedAt: Date | null }> {
    const filter = { email, createdAt: { $gte: since } }
    const [orders, subs] = await Promise.all([
        db.collection('payment_orders').countDocuments(filter),
        db.collection('subscriptions').countDocuments(filter),
    ])
    const oldestRows = await Promise.all([
        db.collection('payment_orders').find(filter).sort({ createdAt: 1 }).limit(1).toArray(),
        db.collection('subscriptions').find(filter).sort({ createdAt: 1 }).limit(1).toArray(),
    ])
    const times = oldestRows.flat().map((r) => new Date(r.createdAt as Date).getTime()).filter((n) => Number.isFinite(n))
    return { count: orders + subs, oldestCreatedAt: times.length ? new Date(Math.min(...times)) : null }
}

type CheckoutRows = {
    find: (filter: Record<string, unknown>) => {
        sort: (by: { createdAt: -1 }) => { limit: (n: number) => { toArray: () => Promise<unknown[]> } }
    }
    updateOne: (filter: Record<string, unknown>, update: Record<string, unknown>) => Promise<unknown>
}

/** A checkout may be resumed only while it still waits to be paid. */
export async function findRecentCheckout(
    rows: Pick<CheckoutRows, 'find'>,
    email: string,
    plan: string,
    since: Date,
): Promise<RecentCreateRow | null> {
    const found = await rows
        .find({ email, plan, status: 'created', createdAt: { $gte: since } })
        .sort({ createdAt: -1 })
        .limit(1)
        .toArray()
    return (found[0] ?? null) as RecentCreateRow | null
}

/** Records what happened to a checkout, and frees its duplicate key so a new one can be made. */
export async function settleCheckout(
    rows: Pick<CheckoutRows, 'updateOne'>,
    id: { orderId: string } | { subscriptionId: string },
    status: string,
): Promise<void> {
    await rows.updateOne(id, { $set: { status }, $unset: { dedupeKey: '' } })
}

export function subscriptionRequest(planId: string, plan: 'pro' | 'team', email: string) {
    return { plan_id: planId, total_count: PLANS[plan].totalCount, customer_notify: 1, notes: { email, plan } }
}

const createOrderSchema = z.object({
    email: emailSchema,
    plan: z.literal('verified'),
    /** The boxes the buyer ticked, word for word. */
    agreed: z.unknown()
})

router.post('/payments/create-order', async (c) => {
    if (!isCheckoutOpen()) {
        return c.json({ error: 'checkout_closed' }, 503)
    }
    if (!isPaymentsConfigured()) {
        return c.json({ error: 'payments_not_configured' }, 503)
    }
    const body = await c.req.json().catch(() => null)
    if (asksForOtherCurrency(body)) return c.json({ error: 'currency_not_supported' }, 400)
    const parsed = createOrderSchema.safeParse(body)
    if (!parsed.success) {
        return c.json({ error: 'invalid_request' }, 400)
    }
    if (!agreedTo('verified', parsed.data.agreed)) return c.json({ error: 'agreement_needed' }, 400)
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    try {
        const db = getDb()
        const email = parsed.data.email.toLowerCase()
        const currency = pricedCurrency(env.RAZORPAY_CURRENCY) ?? DEFAULT_CURRENCY
        const result = await createOnceIdempotent({
            email,
            plan: 'verified',
            buildDoc: (order, dedupeKey, now) => ({
                orderId: order.id, email, plan: 'verified', amount: order.amount,
                currency: order.currency, status: 'created', createdAt: now, dedupeKey,
            }),
            externalBody: (order) => ({
                orderId: order.id, amount: order.amount, currency: order.currency, keyId: env.RAZORPAY_KEY_ID,
            }),
            existingBody: (row) => ({
                orderId: row.orderId, amount: row.amount, currency: row.currency, keyId: env.RAZORPAY_KEY_ID,
            }),
            effects: {
                now: () => new Date(),
                findRecent: (e, p, since) => findRecentCheckout(db.collection('payment_orders'), e, p, since),
                countRecentHour: (e, since) => countRecentCreatesHybrid(db, e, since),
                createExternal: async () => {
                    const rzp = getRazorpay()
                    const receipt = `vrf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    return (rzp.orders as any).create({
                        amount: PRICES[currency].verified,
                        currency,
                        receipt,
                        notes: { email, plan: 'verified' }
                    })
                },
                insertCreate: async (doc) => { await db.collection('payment_orders').insertOne(doc) },
            },
        })
        if (result.status === 200) {
            await saveConsent(db as unknown as SalesDb, { product: 'verified', order: String(result.body.orderId), email, at: new Date() })
        }
        return c.json(result.body, result.status)
    } catch (err) {
        apiLogger.error('create-order failed', { error: err instanceof Error ? err.message : 'Unknown' })
        return c.json({ error: 'server_error' }, 500)
    }
})

const createSubSchema = z.object({
    email: emailSchema,
    plan: z.enum(['pro', 'team']),
    agreed: z.unknown()
})

router.post('/payments/create-subscription', async (c) => {
    if (!isCheckoutOpen()) {
        return c.json({ error: 'checkout_closed' }, 503)
    }
    if (!isPaymentsConfigured()) {
        return c.json({ error: 'payments_not_configured' }, 503)
    }
    const body = await c.req.json().catch(() => null)
    if (asksForOtherCurrency(body)) return c.json({ error: 'currency_not_supported' }, 400)
    const parsed = createSubSchema.safeParse(body)
    if (!parsed.success) {
        return c.json({ error: 'invalid_request' }, 400)
    }
    if (!agreedTo(parsed.data.plan, parsed.data.agreed)) return c.json({ error: 'agreement_needed' }, 400)
    const planId = getSubscriptionPlanId(parsed.data.plan)
    if (!planId) {
        return c.json({ error: 'subscription_plan_not_configured' }, 501)
    }
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    try {
        const db = getDb()
        const email = parsed.data.email.toLowerCase()
        const plan = parsed.data.plan
        const result = await createOnceIdempotent({
            email,
            plan,
            buildDoc: (sub, dedupeKey, now) => ({
                subscriptionId: sub.id, email, plan,
                status: sub.status ?? 'created', createdAt: now, dedupeKey,
            }),
            externalBody: (sub) => ({ subscriptionId: sub.id, keyId: env.RAZORPAY_KEY_ID }),
            existingBody: (row) => ({ subscriptionId: row.subscriptionId, keyId: env.RAZORPAY_KEY_ID }),
            effects: {
                now: () => new Date(),
                findRecent: (e, p, since) => findRecentCheckout(db.collection('subscriptions'), e, p, since),
                countRecentHour: (e, since) => countRecentCreatesHybrid(db, e, since),
                createExternal: async () => {
                    const rzp = getRazorpay()
                    if (!planChargesOurPrice(await rzp.plans.fetch(planId), plan)) {
                        throw new Error(`the ${plan} plan at Razorpay does not charge the price we show`)
                    }
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    return (rzp.subscriptions as any).create(subscriptionRequest(planId, plan, email))
                },
                insertCreate: async (doc) => { await db.collection('subscriptions').insertOne(doc) },
            },
        })
        if (result.status === 200) {
            await saveConsent(db as unknown as SalesDb, { product: plan, order: String(result.body.subscriptionId), email, at: new Date() })
        }
        return c.json(result.body, result.status)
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
    completePaymentEvent?: (key: string) => Promise<unknown>
    /** Writes the payment on our copy of the sale, and sends the buyer's one "you paid" email. */
    markPaid?: (sale: PaidSale) => Promise<unknown>
    grantEntitlement: (input: {
        email: string
        tier: 'verified' | 'pro' | 'team'
        razorpayPaymentId?: string
        razorpayOrderId?: string
        razorpaySubscriptionId?: string
        razorpayChargedAt?: Date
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

export type PaidSale = {
    orderId?: string
    subscriptionId?: string
    paymentId: string
    paidAt: Date
    /** Monthly plans: the end of the month this payment bought. */
    currentEnd?: Date
}

const fromSeconds = (seconds: number | null | undefined): Date | undefined =>
    typeof seconds === 'number' && seconds > 0 ? new Date(seconds * 1000) : undefined

export type RazorpayPayment = {
    id?: string
    /** Unix seconds. */
    created_at?: number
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
    let isNew = false
    try {
        isNew = await effects.recordPaymentEvent({
            eventId: eventKey,
            paymentId,
            orderId,
            subscriptionId,
            type: 'verify',
            status: 'verified',
            // Never the address: the stored record is the only copy that matters.
            raw: { orderId, subscriptionId }
        })
    } catch (err) {
        if (err instanceof PaymentEventBusyError) return { status: 503, body: { error: 'payment_event_working' } }
        throw err
    }
    if (isNew) {
        try {
            await effects.grantEntitlement({
                email: grantEmail,
                tier: grantTier,
                razorpayPaymentId: paymentId,
                razorpayOrderId: orderId,
                razorpaySubscriptionId: subscriptionId,
                ...(payment.created_at && subscriptionId ? { razorpayChargedAt: fromSeconds(payment.created_at) } : {})
            })
            // This key is specifically the grant fence. Once granted it remains done even if a
            // later paid-row or mail effect needs its own retry.
            await effects.completePaymentEvent?.(eventKey)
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
    const paidAt = fromSeconds(payment.created_at)
    // An absent provider timestamp is unknown, not "now". The webhook/job can supply it later.
    if (paidAt) await effects.markPaid?.({ orderId, subscriptionId, paymentId, paidAt })
    else effects.logWarn('payment_paid_at_unknown', { paymentId, orderId, subscriptionId })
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
                completePaymentEvent,
                markPaid: recordSale,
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

export type PaymentStatusDeps = {
    connectDb: () => Promise<unknown>
    getEntitlement: (email: string) => Promise<{ tier?: unknown; status?: unknown; updatedAt?: unknown } | null>
}

export function createPaymentStatusHandler(deps?: Partial<PaymentStatusDeps>) {
    return async (c: Context) => {
        const email = c.req.query('email') ?? ''
        const parsed = emailSchema.safeParse(email)
        if (!parsed.success) {
            return c.json({ error: 'invalid_email' }, 400)
        }
        if (deps?.connectDb) {
            await deps.connectDb()
        } else {
            const env = validateEnv()
            await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
        }
        const lookup = deps?.getEntitlement ?? getEntitlement
        const ent = await lookup(parsed.data)
        if (!ent) return c.json({ tier: null, status: 'none' })
        return c.json({ tier: ent.tier, status: ent.status, updatedAt: ent.updatedAt })
    }
}

router.get('/payments/status', verifyAdminToken, createPaymentStatusHandler())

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
            created_at?: number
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
    // Razorpay has no `payment.refunded` event: a refund arrives as refund.created / .processed /
    // .failed / .speed_changed, carrying the refund that names the payment it returned.
    refund?: {
        entity?: {
            id?: string
            payment_id?: string
            amount?: number
            status?: string
        }
    }
    subscription?: { entity?: { id?: string; notes?: Record<string, string>; status?: string; current_end?: number | null } }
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
    // The live payment, re-read at grant time: the signed body was true when Razorpay produced the
    // event, not when we process it (a refund can land in between). Optional so a test can opt out.
    fetchPayment?: (paymentId: string) => Promise<RazorpayPayment | null>
    // Which address and tier a payment bought, for a refund to take back. Optional: without it the
    // webhook logs and settles rather than guessing.
    findEntitlementForPayment?: (paymentId: string) => Promise<{ email: string; tier: 'verified' | 'pro' | 'team' } | null>
    // Writes the refunded/cancelled state on one tier. Never creates a row.
    revokeEntitlement?: (input: {
        email: string
        tier: 'verified' | 'pro' | 'team'
        reason: 'refunded' | 'cancelled'
        razorpayPaymentId?: string
        razorpayRefundId?: string
        razorpaySubscriptionId?: string
    }) => Promise<unknown>
    grantEntitlement: (input: {
        email: string
        tier: 'verified' | 'pro' | 'team'
        razorpayPaymentId?: string
        razorpayOrderId?: string
        razorpaySubscriptionId?: string
        razorpayChargedAt?: Date
    }) => Promise<unknown>
    /** Finishes our sale/claim as well as access; false means no stored sale was found. */
    finishRefund?: (input: { paymentId: string; refundId?: string; amount: number }) => Promise<boolean>
    failRefund?: (input: { paymentId: string; refundId?: string; why: string }) => Promise<void>
    completePaymentEvent?: (key: string) => Promise<unknown>
    // Marks the matching slot_orders row paid (no-op for entitlement orders).
    markSlotOrderPaid: (input: { orderId: string; amount?: number; currency?: string; paymentId?: string; paidAt?: Date }) => Promise<unknown>
    markPaid?: (sale: PaidSale) => Promise<unknown>
    // Removes the payment_events dedupe key so a redelivery reprocesses after a
    // failed side effect (idempotent effects make the replay safe).
    deletePaymentEvent: (key: string) => Promise<unknown>
    // Writes what happened on our copy of the order or subscription, so it is not resumed.
    settleCheckout?: (input: { orderId?: string; subscriptionId?: string; status: string }) => Promise<unknown>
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
    let isNew = false
    try {
        isNew = await effects.recordPaymentEvent({
            eventId: dedupeKey,
            paymentId,
            orderId,
            subscriptionId: subscription?.id,
            type: event,
            status: subscription?.status,
            raw: evt
        })
    } catch (err) {
        if (err instanceof PaymentEventBusyError) return { status: 503, body: { error: 'payment_event_working' } }
        throw err
    }
    if (!isNew) {
        return { status: 200, body: { ok: true, deduped: true } }
    }
    // Set once a grant lands. The money-scoped grant key is unpublished only when the GRANT itself
    // failed: a later side effect throwing must not reopen a settled grant, or an old captured event
    // redelivered after a refund would re-activate the tier the refund just took back (F3).
    let grantSucceeded = false
    const grantOnce = async (grant: Parameters<WebhookEffects['grantEntitlement']>[0]) => {
        await effects.grantEntitlement(grant)
        grantSucceeded = true
        if (claimedGrantKey) await effects.completePaymentEvent?.(claimedGrantKey)
    }
    try {
        // The payment bar (Jay, 3 Dec 2026): grant only on a captured payment with
        // nothing refunded and the amount and currency the order was created for.
        // Every refusal is logged by name and returns 200, so Razorpay neither
        // retries nor reopens a settled refusal.
        //
        // The signed body was true when Razorpay produced the event, not when we process it, so a
        // grant re-reads the live payment first — the browser confirm path already does (F3). A read
        // that throws propagates: Razorpay's retry reprocesses, which is right for a transient error.
        const grantEvent =
            event === 'payment.captured' || event === 'order.paid' || event === 'subscription.charged'
        const refund = evt.payload?.refund?.entity
        const refundEvent = event.startsWith('refund.') && Boolean(refund)
        const lookupPaymentId = refund?.payment_id ?? paymentId
        let live: RazorpayPayment | null = null
        if ((grantEvent || refundEvent) && lookupPaymentId) {
            if (!effects.fetchPayment) {
                if (refundEvent) throw new Error('live payment lookup is not configured for a refund')
            } else {
                live = await effects.fetchPayment(lookupPaymentId)
                if (refundEvent && (!live || live.id !== lookupPaymentId)) {
                    // Never decide full/partial from an old or missing embedded payment.
                    throw new Error(`live payment ${lookupPaymentId} could not be read for a refund`)
                }
            }
        }
        // Never fall back to the stale body when a live read was asked for and came back empty.
        const liveMissing = Boolean(effects.fetchPayment && grantEvent && paymentId && !live)
        if (liveMissing) effects.logWarn('payment_not_found_at_grant', { paymentId, orderId })
        const source = live ?? payment
        const captured = !liveMissing && source?.status === 'captured'
        const refunded = (source?.amount_refunded ?? 0) > 0 || Boolean(source?.refund_status)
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
                status: source?.status,
                amountRefunded: source?.amount_refunded,
                refundStatus: source?.refund_status
            })
        // payment.authorized arrives before payment.captured and may be out of order — log only.
        // Grant on capture / subscription charge. Never expose internals.
        if (event === 'payment.captured' || event === 'order.paid') {
            const reason = barRefusal()
            if (reason) {
                warnBar(reason)
            } else {
                const stored = orderId && effects.findPaymentOrder ? await effects.findPaymentOrder(orderId) : null
                if (!stored) {
                    // Sponsors pay into slot_orders, not payment_orders; the flip below
                    // still runs. An entitlement payment with no order buys nothing.
                    effects.logWarn('order_not_found', { paymentId, orderId })
                } else if (source?.amount !== stored.amount) {
                    effects.logWarn('payment_amount_mismatch', { paymentId, orderId })
                } else if (source?.currency !== stored.currency) {
                    effects.logWarn('payment_currency_mismatch', { paymentId, orderId })
                } else if (!(await claimGrant(paymentId))) {
                    // The other caller already granted this payment. Bookkeeping row only.
                    effects.logWarn('payment_grant_deduplicated', { paymentId, orderId })
                } else {
                    await grantOnce({
                        email: stored.email,
                        tier: stored.plan,
                        razorpayPaymentId: paymentId,
                        razorpayOrderId: stored.orderId
                    })
                }
            }
        }
        if (event === 'subscription.charged' && subscription?.id) {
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
                    const chargedAt = fromSeconds(source?.created_at)
                    await grantOnce({
                        email: stored.email,
                        tier: stored.plan,
                        razorpayPaymentId: paymentId,
                        razorpaySubscriptionId: subscription.id,
                        ...(chargedAt ? { razorpayChargedAt: chargedAt } : {})
                    })
                }
            }
        }
        // A refund or a terminated subscription takes the tier back (F2). Razorpay sends no
        // `payment.refunded`: refunds arrive as refund.* with the payment they returned, and the
        // stored per-tier payment id is the only join (a refund carries none of our order notes).
        if (refund && (event === 'refund.failed' || refund.status === 'failed')) {
            const refundPaymentId = refund.payment_id ?? paymentId
            if (refundPaymentId) await effects.failRefund?.({ paymentId: refundPaymentId, refundId: refund.id, why: `refund ${refund.id ?? ''} failed` })
        }
        if (refund && refund.status === 'processed') {
            const refundPaymentId = refund.payment_id ?? paymentId
            // Only the live payment decides whether this was a FULL refund. In particular, do not
            // interpret a partial/absent embedded payment as permission to leave access forever.
            const fullRefund = Boolean(live && (
                live.refund_status === 'full' ||
                (typeof live.amount === 'number' && live.amount > 0 &&
                    typeof live.amount_refunded === 'number' && live.amount_refunded >= live.amount)
            ))
            if (!fullRefund) {
                effects.logWarn('refund_partial_ignored', {
                    refundId: refund.id,
                    paymentId: refundPaymentId,
                    amount: live?.amount,
                    amountRefunded: live?.amount_refunded,
                    refundStatus: live?.refund_status
                })
            } else if (!refundPaymentId || typeof live?.amount !== 'number') {
                effects.logWarn('refund_without_payment', { refundId: refund.id })
            } else {
                const finished = await effects.finishRefund?.({
                    paymentId: refundPaymentId,
                    refundId: refund.id,
                    amount: live.amount,
                })
                // A hand-made refund may have no claim. finishRefund still repairs row and tier;
                // this fallback covers old data for which only the entitlement can locate a buyer.
                if (!finished) {
                    if (!effects.findEntitlementForPayment || !effects.revokeEntitlement) {
                        effects.logWarn('refund_revoke_not_wired', { refundId: refund.id })
                    } else {
                        const holder = await effects.findEntitlementForPayment(refundPaymentId)
                        if (!holder) {
                            effects.logWarn('refund_no_entitlement', { refundId: refund.id, paymentId: refundPaymentId })
                        } else {
                            await effects.revokeEntitlement({
                                email: holder.email,
                                tier: holder.tier,
                                reason: 'refunded',
                                razorpayPaymentId: refundPaymentId,
                                razorpayRefundId: refund.id
                            })
                        }
                    }
                }
            }
        }
        // Only cancelled and completed are unambiguously terminal; halted has stopped billing, so it
        // revokes too and a later successful charge writes the tier back through the grant path. A
        // pause still bills the period the buyer paid for, so it is left alone. 'subscription.expired'
        // is handled defensively with the same revoke: whether or not Razorpay ever sends it as a
        // distinct event, an expired subscription is terminal by name and revoking is parity, never
        // a new behaviour (pinned in payments.test.ts).
        if (
            subscription?.id &&
            (event === 'subscription.cancelled' ||
                event === 'subscription.completed' ||
                event === 'subscription.halted' ||
                event === 'subscription.expired')
        ) {
            if (!effects.revokeEntitlement) {
                effects.logWarn('subscription_revoke_not_wired', { subscriptionId: subscription.id })
            } else {
                const stored = await effects.findSubscription(subscription.id)
                if (!stored) {
                    effects.logWarn('subscription_not_found', { subscriptionId: subscription.id })
                } else {
                    await effects.revokeEntitlement({
                        email: stored.email,
                        tier: stored.plan,
                        reason: 'cancelled',
                        razorpaySubscriptionId: subscription.id
                    })
                }
            }
        }
        if (subscription?.id && event.startsWith('subscription.')) {
            await effects.settleCheckout?.({
                subscriptionId: subscription.id,
                status: subscription.status ?? event.slice('subscription.'.length),
            })
        }
        if (barOk && (event === 'payment.captured' || event === 'order.paid') && orderId) {
            await effects.settleCheckout?.({ orderId, status: 'paid' })
        }
        const paidAt = fromSeconds(source?.created_at)
        if (barOk && paymentId && paidAt && (event === 'payment.captured' || event === 'order.paid') && orderId) {
            await effects.markPaid?.({ orderId, paymentId, paidAt })
        }
        if (barOk && paymentId && paidAt && event === 'subscription.charged' && subscription?.id) {
            await effects.markPaid?.({
                subscriptionId: subscription.id,
                paymentId,
                paidAt,
                currentEnd: fromSeconds(subscription.current_end),
            })
        }
        // Sponsor inventory: the same captured payment flips slot_orders created -> paid
        // (idempotent inside), so /sponsor/metrics occupancy and revenue read real numbers.
        if (barOk && (event === 'payment.captured' || event === 'order.paid') && orderId) {
            await effects.markSlotOrderPaid({ orderId, amount: source?.amount, currency: source?.currency, paymentId, paidAt })
        }
    } catch (err) {
        if (err instanceof PaymentEventBusyError) {
            // Keep the working fences: Razorpay retries, and a genuinely stale key can be taken over.
            return { status: 503, body: { error: 'payment_event_working' } }
        }
        // The dedupe keys were committed BEFORE the side effects, so returning the
        // error as-is would let Razorpay's retry hit the dedupe and skip the
        // effect forever (a paid slot stuck at 'created'). Remove both keys first:
        // redelivery then reprocesses, and both effects are idempotent
        // (grantEntitlement upserts, markSponsorOrderPaid only flips 'created').
        // The grant key is removed only when the grant itself failed: once it has
        // landed, a redelivery must dedupe instead of granting a second time.
        // Cleanup is best-effort: the original failure still surfaces as 500.
        try {
            await effects.deletePaymentEvent(dedupeKey)
        } catch {
            effects.logWarn('webhook dedupe key cleanup failed')
        }
        if (claimedGrantKey && !grantSucceeded) {
            try {
                await effects.deletePaymentEvent(claimedGrantKey)
            } catch {
                effects.logWarn('webhook grant key cleanup failed')
            }
        }
        throw err
    }
    await effects.completePaymentEvent?.(dedupeKey)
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

/** The buyer's "you paid" email. The payment is settled already, so a failed letter only waits for the job. */
export async function mailPaid(
    store: Purchase['store'],
    id: { orderId: string } | { subscriptionId: string },
    db: SalesDb = getDb() as unknown as SalesDb,
    send = sendSaleMail,
): Promise<void> {
    try {
        const row = await db.collection(store).findOne(id)
        const sale = row && asPurchase(store, row)
        if (sale && (await send(paidMail(sale))).ok) {
            await db.collection(store).updateOne(id, { $set: { paidMailAt: new Date() } })
        }
    } catch (err) {
        apiLogger.error('paid mail failed', { error: err instanceof Error ? err.message : 'Unknown' })
    }
}

async function recordSale({ orderId, subscriptionId, ...payment }: PaidSale): Promise<void> {
    const store = subscriptionId ? 'subscriptions' : 'payment_orders'
    const id = subscriptionId ? { subscriptionId } : { orderId: String(orderId) }
    const db = getDb() as unknown as SalesDb
    if (await markPaid(db.collection(store), id, payment)) await mailPaid(store, id, db)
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
                // The signed body was true when Razorpay produced the event, not now: re-read the
                // live payment before granting, as the browser confirm path does.
                fetchPayment: isPaymentsConfigured()
                    ? async (paymentId: string) => {
                          const rzp = getRazorpay()
                          // eslint-disable-next-line @typescript-eslint/no-explicit-any
                          return (await (rzp.payments as any).fetch(paymentId)) as RazorpayPayment
                      }
                    : undefined,
                findEntitlementForPayment: findEntitlementByPaymentId,
                revokeEntitlement,
                finishRefund: ({ paymentId, refundId, amount }) => finishRefund({
                    db: getDb() as unknown as SalesDb, paymentId, refundId, amount,
                }),
                failRefund: (input) => failRefund({ db: getDb() as unknown as SalesDb, ...input }),
                completePaymentEvent,
                grantEntitlement,
                markPaid: recordSale,
                markSlotOrderPaid: async (input) => {
                    const slots = getDb().collection<SlotOrderDoc>('slot_orders')
                    const db = getDb() as unknown as SalesDb
                    const paid = await markSponsorOrderPaid(slots, {
                        ...input,
                        onConflict: (orderId) => refundSponsorConflict(orderId, db),
                    })
                    if (paid) await mailPaid('slot_orders', { orderId: input.orderId })
                },
                deletePaymentEvent,
                settleCheckout: ({ orderId, subscriptionId, status }) =>
                    subscriptionId
                        ? settleCheckout(getDb().collection('subscriptions'), { subscriptionId }, status)
                        : settleCheckout(getDb().collection('payment_orders'), { orderId: String(orderId) }, status),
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
