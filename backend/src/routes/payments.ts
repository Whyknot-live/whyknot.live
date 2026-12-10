import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import crypto from 'node:crypto'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import {
    getRazorpay,
    getSubscriptionPlanId,
    isLaunchSkipPlan,
    isPaymentsConfigured,
    LAUNCH_SKIP_PLANS,
    PLANS,
    type LaunchSkipPlan
} from '../utils/razorpay'
import { deletePaymentEvent, grantEntitlement, getEntitlement, recordPaymentEvent } from '../utils/entitlements'
import { markSponsorOrderPaid, type SlotOrderDoc } from './sponsor'
import { makerSessionSecret } from './submit'
import { signMakerSession } from '../utils/maker-session'
import {
    isValidLaunchSlotDate,
    normalizeUrl,
    slugify,
    TAGLINE_MAX_LENGTH
} from '../utils/submit'
import { apiLogger } from '../utils/logger'

const router = new Hono()

router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

const emailSchema = z.string().email().max(254)

// A launch skip checkout in flight holds its priority slot for 15 minutes
// (modeled on sponsor.ts pending slot holds).
export const LAUNCH_SKIP_HOLD_MINUTES = 15
export const LAUNCH_SKIP_HOLD_MS = LAUNCH_SKIP_HOLD_MINUTES * 60 * 1000
export const PRIORITY_SLOT_CAPACITY_PER_DAY = 3
export const LAUNCH_SKIP_REFUND_POLICY = 'auto_refund_if_rejected'

export function isLaunchSkipHoldActive(
    doc: { status?: string; createdAt?: Date | string | null },
    now: Date = new Date()
): boolean {
    if (doc.status !== 'created') return false
    if (!doc.createdAt) return false
    const created = doc.createdAt instanceof Date ? doc.createdAt : new Date(doc.createdAt)
    const createdMs = created.getTime()
    if (Number.isNaN(createdMs)) return false
    return now.getTime() - createdMs < LAUNCH_SKIP_HOLD_MS
}

export type LaunchSkipSubmissionDraft = {
    url: string
    urlNormalized: string
    name: string
    tagline: string
    topics: string[]
    makerHandle: string
    story: string
}

export type LaunchSkipOrderDoc = {
    orderId: string
    email: string
    plan: LaunchSkipPlan
    slotDate: string
    amount: number
    currency: string
    status: 'created' | 'paid' | 'superseded'
    refundPolicy: string
    submission: LaunchSkipSubmissionDraft
    submissionSlug?: string
    paymentId?: string
    holdExpiresAt: Date
    createdAt: Date
    paidAt?: Date
}

export interface LaunchSkipOrderStore {
    findOne(filter: Record<string, unknown>): Promise<LaunchSkipOrderDoc | null>
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>
    ): Promise<{ matchedCount: number }>
}

export interface LaunchSkipSubmissionStore {
    findOne(filter: Record<string, unknown>): Promise<{ slug?: string; slotDate?: string; paymentOrderId?: string } | null>
    insertOne(doc: Record<string, unknown>): Promise<unknown>
}

export type FinalizeLaunchSkipResult =
    | { found: false }
    | { found: true; ok: false; reason: 'amount_mismatch' | 'currency_mismatch' | 'already_submitted' }
    | {
          found: true
          ok: true
          alreadyPaid: boolean
          slug: string
          slotDate: string
          makerHandle: string
          plan: LaunchSkipPlan
          refundPolicy: string
      }

/**
 * Idempotent finalization for launch skip orders, shared by POST /payments/verify
 * and POST /payments/webhook. Validates amount/currency, inserts the submission on
 * the reserved priority date with refund-if-rejected recorded, and marks the order paid.
 * Paid skip never influences scores, ranks, or badges (C3).
 */
export async function finalizeLaunchSkipOrder(
    stores: {
        orders: LaunchSkipOrderStore
        submissions: LaunchSkipSubmissionStore
    },
    input: { orderId: string; paymentId?: string; amount?: number; currency?: string }
): Promise<FinalizeLaunchSkipResult> {
    const orderDoc = await stores.orders.findOne({ orderId: input.orderId })
    if (!orderDoc) return { found: false }

    if (typeof input.amount === 'number' && input.amount !== orderDoc.amount) {
        apiLogger.warn('launch skip payment amount mismatch', { orderId: input.orderId })
        return { found: true, ok: false, reason: 'amount_mismatch' }
    }
    if (typeof input.currency === 'string' && input.currency !== orderDoc.currency) {
        apiLogger.warn('launch skip payment currency mismatch', { orderId: input.orderId })
        return { found: true, ok: false, reason: 'currency_mismatch' }
    }

    if (orderDoc.status === 'paid' && orderDoc.submissionSlug) {
        return {
            found: true,
            ok: true,
            alreadyPaid: true,
            slug: orderDoc.submissionSlug,
            slotDate: orderDoc.slotDate,
            makerHandle: orderDoc.submission.makerHandle,
            plan: orderDoc.plan,
            refundPolicy: orderDoc.refundPolicy
        }
    }

    const existingByUrl = await stores.submissions.findOne({
        urlNormalized: orderDoc.submission.urlNormalized
    })
    let slug: string
    if (existingByUrl && existingByUrl.slug) {
        if (existingByUrl.paymentOrderId && existingByUrl.paymentOrderId !== orderDoc.orderId) {
            return { found: true, ok: false, reason: 'already_submitted' }
        }
        slug = String(existingByUrl.slug)
    } else {
        const base = slugify(orderDoc.submission.name) || 'launch'
        slug = base
        for (let attempt = 2; ; attempt += 1) {
            const clash = await stores.submissions.findOne({ slug })
            if (!clash) break
            slug = `${base}-${attempt}`
        }
        const now = new Date()
        await stores.submissions.insertOne({
            url: orderDoc.submission.url,
            urlNormalized: orderDoc.submission.urlNormalized,
            name: orderDoc.submission.name,
            slug,
            tagline: orderDoc.submission.tagline,
            topics: orderDoc.submission.topics,
            makerHandle: orderDoc.submission.makerHandle,
            story: orderDoc.submission.story,
            status: 'queued',
            slotDate: orderDoc.slotDate,
            launchTier: orderDoc.plan,
            paymentOrderId: orderDoc.orderId,
            paymentId: input.paymentId ?? null,
            refundPolicy: orderDoc.refundPolicy,
            createdAt: now,
            updatedAt: now
        })
    }

    await stores.orders.updateOne(
        { orderId: orderDoc.orderId },
        {
            $set: {
                status: 'paid',
                paidAt: new Date(),
                paymentId: input.paymentId ?? orderDoc.paymentId ?? null,
                submissionSlug: slug
            }
        }
    )

    return {
        found: true,
        ok: true,
        alreadyPaid: false,
        slug,
        slotDate: orderDoc.slotDate,
        makerHandle: orderDoc.submission.makerHandle,
        plan: orderDoc.plan,
        refundPolicy: orderDoc.refundPolicy
    }
}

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
        fastTrackAmountPaise: PLANS.fast_track.amountPaise,
        skipQueueAmountPaise: PLANS.skip_queue.amountPaise,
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

const launchOrderSchema = z.object({
    email: emailSchema,
    plan: z.enum(LAUNCH_SKIP_PLANS),
    slotDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/),
    url: z.string().trim().min(1).max(2048),
    name: z.string().trim().min(1).max(120),
    tagline: z.string().trim().min(1).max(TAGLINE_MAX_LENGTH),
    topics: z.array(z.string().trim().min(1).max(48)).max(5).default([]),
    makerHandle: z.string().trim().min(1).max(64),
    story: z.string().trim().max(5000).optional()
})

// One-time INR Razorpay order for Fast-track (INR 1,299) or Skip the queue (INR 2,499)
// with a 15-minute pending slot hold.
router.post('/payments/launch-order', async (c) => {
    if (!isPaymentsConfigured()) {
        return c.json({ error: 'payments_not_configured' }, 503)
    }
    const body = await c.req.json().catch(() => null)
    const parsed = launchOrderSchema.safeParse(body)
    if (!parsed.success) {
        return c.json({ error: 'invalid_request' }, 400)
    }
    if (!isValidLaunchSlotDate(parsed.data.slotDate)) {
        return c.json({ error: 'invalid_slot_date' }, 400)
    }
    let normalized: string
    try {
        normalized = normalizeUrl(parsed.data.url)
    } catch {
        return c.json({ error: 'invalid_url' }, 400)
    }

    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    try {
        const db = getDb()
        const urlNormalized = normalized.toLowerCase()
        const emailLower = parsed.data.email.toLowerCase()

        const existingSubmission = await db.collection('submissions').findOne({ urlNormalized })
        if (existingSubmission) {
            return c.json({ error: 'already_submitted' }, 409)
        }

        const ordersCol = db.collection<LaunchSkipOrderDoc>('launch_skip_orders')
        // Allow the same maker to supersede their own abandoned pending checkout.
        await ordersCol.updateMany(
            {
                email: emailLower,
                'submission.urlNormalized': urlNormalized,
                status: 'created'
            },
            { $set: { status: 'superseded' } }
        )

        const now = new Date()
        const holdCutoff = new Date(now.getTime() - LAUNCH_SKIP_HOLD_MS)
        const activePriorityCount = await ordersCol.countDocuments({
            slotDate: parsed.data.slotDate,
            $or: [
                { status: 'paid' },
                { status: 'created', createdAt: { $gte: holdCutoff } }
            ]
        })
        if (activePriorityCount >= PRIORITY_SLOT_CAPACITY_PER_DAY) {
            return c.json({ error: 'slot_taken' }, 409)
        }

        const planConfig = PLANS[parsed.data.plan]
        const currency = env.RAZORPAY_CURRENCY ?? 'INR'
        const rzp = getRazorpay()
        const receipt = `lsk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const order = await (rzp.orders as any).create({
            amount: planConfig.amountPaise,
            currency,
            receipt,
            notes: {
                email: emailLower,
                plan: parsed.data.plan,
                slotDate: parsed.data.slotDate,
                url: normalized,
                refundPolicy: LAUNCH_SKIP_REFUND_POLICY
            }
        })

        const holdExpiresAt = new Date(now.getTime() + LAUNCH_SKIP_HOLD_MS)
        await ordersCol.insertOne({
            orderId: order.id,
            email: emailLower,
            plan: parsed.data.plan,
            slotDate: parsed.data.slotDate,
            amount: order.amount,
            currency: order.currency,
            status: 'created',
            refundPolicy: LAUNCH_SKIP_REFUND_POLICY,
            submission: {
                url: normalized,
                urlNormalized,
                name: parsed.data.name,
                tagline: parsed.data.tagline,
                topics: parsed.data.topics,
                makerHandle: parsed.data.makerHandle,
                story: parsed.data.story ?? ''
            },
            holdExpiresAt,
            createdAt: now
        })

        return c.json({
            orderId: order.id,
            amount: order.amount,
            currency: order.currency,
            keyId: env.RAZORPAY_KEY_ID,
            slotDate: parsed.data.slotDate,
            plan: parsed.data.plan,
            holdExpiresAt: holdExpiresAt.toISOString(),
            refundPolicy: LAUNCH_SKIP_REFUND_POLICY
        })
    } catch (err) {
        apiLogger.error('launch-order failed', { error: err instanceof Error ? err.message : 'Unknown' })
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
    plan: z.enum(['verified', 'pro', 'team', 'fast_track', 'skip_queue']),
    razorpay_order_id: z.string().min(1).optional(),
    razorpay_payment_id: z.string().min(1),
    razorpay_signature: z.string().min(1),
    razorpay_subscription_id: z.string().min(1).optional()
})

router.post('/payments/verify', async (c) => {
    if (!isPaymentsConfigured()) {
        return c.json({ error: 'payments_not_configured' }, 503)
    }
    const body = await c.req.json().catch(() => null)
    const parsed = verifySchema.safeParse(body)
    if (!parsed.success) {
        return c.json({ error: 'invalid_request' }, 400)
    }
    const env = validateEnv()
    const secret = env.RAZORPAY_KEY_SECRET ?? ''
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, razorpay_subscription_id } = parsed.data
    // Per Razorpay docs (Integration Steps → Verify Payment Signature):
    // HMAC-SHA256(order_id|payment_id, key_secret). order_id must be the
    // server-created order — re-fetch it below and check amount, never trust checkout.
    // Subscriptions: HMAC-SHA256(payment_id|subscription_id, key_secret).
    let ok = false
    if (razorpay_order_id) {
        ok = verifyOrderSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature, secret)
    } else if (razorpay_subscription_id) {
        const expected = crypto
            .createHmac('sha256', secret)
            .update(`${razorpay_payment_id}|${razorpay_subscription_id}`)
            .digest('hex')
        ok = timingSafeEqualHex(expected, razorpay_signature)
    }
    if (!ok) {
        apiLogger.warn('payment verify signature mismatch', { email: parsed.data.email })
        return c.json({ error: 'invalid_signature' }, 400)
    }

    const plan = parsed.data.plan
    let fetchedOrderAmount: number | undefined
    let fetchedOrderCurrency: string | undefined

    // Server-side order check: order must exist and match the plan amount.
    if (razorpay_order_id && (plan === 'verified' || isLaunchSkipPlan(plan))) {
        const expectedAmount = PLANS[plan].amountPaise
        try {
            const rzp = getRazorpay()
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const order = await (rzp.orders as any).fetch(razorpay_order_id)
            if (order?.amount !== expectedAmount || order?.currency !== (env.RAZORPAY_CURRENCY ?? 'INR')) {
                apiLogger.warn('payment verify amount mismatch', { orderId: razorpay_order_id })
                return c.json({ error: 'amount_mismatch' }, 400)
            }
            fetchedOrderAmount = order.amount
            fetchedOrderCurrency = order.currency
        } catch (err) {
            apiLogger.error('payment verify order fetch failed', { error: err instanceof Error ? err.message : 'Unknown' })
            return c.json({ error: 'server_error' }, 500)
        }
    }
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const isNew = await recordPaymentEvent({
        paymentId: razorpay_payment_id,
        orderId: razorpay_order_id,
        subscriptionId: razorpay_subscription_id,
        type: 'verify',
        status: 'verified',
        raw: { email: parsed.data.email, plan }
    })

    if (isLaunchSkipPlan(plan)) {
        if (!razorpay_order_id) {
            return c.json({ error: 'invalid_request' }, 400)
        }
        const db = getDb()
        const finalized = await finalizeLaunchSkipOrder(
            {
                orders: db.collection<LaunchSkipOrderDoc>('launch_skip_orders'),
                submissions: db.collection('submissions')
            },
            {
                orderId: razorpay_order_id,
                paymentId: razorpay_payment_id,
                amount: fetchedOrderAmount,
                currency: fetchedOrderCurrency
            }
        )
        if (!finalized.found) {
            return c.json({ error: 'order_not_found' }, 404)
        }
        if (!finalized.ok) {
            return c.json({ error: finalized.reason }, finalized.reason === 'already_submitted' ? 409 : 400)
        }
        const editToken = await signMakerSession(
            { slug: finalized.slug, makerHandle: finalized.makerHandle },
            makerSessionSecret(env)
        )
        return c.json({
            ok: true,
            slug: finalized.slug,
            slotDate: finalized.slotDate,
            url: `/launches/${finalized.slug}`,
            editToken,
            plan: finalized.plan,
            refundPolicy: finalized.refundPolicy
        })
    }

    if (isNew) {
        await grantEntitlement({
            email: parsed.data.email,
            tier: plan,
            razorpayPaymentId: razorpay_payment_id,
            razorpayOrderId: razorpay_order_id,
            razorpaySubscriptionId: razorpay_subscription_id
        })
    }
    return c.json({ ok: true })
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
            // Signed payload fields read for the sponsor slot flip only.
            amount?: number
            currency?: string
            notes?: Record<string, string>
        }
    }
    subscription?: { entity?: { id?: string; notes?: Record<string, string>; status?: string } }
}
type WebhookEvent = { event?: string; payload?: WebhookEventPayload }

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
    grantEntitlement: (input: {
        email: string
        tier: 'verified' | 'pro' | 'team'
        razorpayPaymentId?: string
        razorpayOrderId?: string
        razorpaySubscriptionId?: string
    }) => Promise<unknown>
    // Marks the matching slot_orders row paid (no-op for entitlement orders).
    markSlotOrderPaid: (input: { orderId: string; amount?: number; currency?: string }) => Promise<unknown>
    // Finalizes a launch_skip_orders row into a queued submission on its reserved date.
    finalizeLaunchSkipOrder?: (input: {
        orderId: string
        paymentId?: string
        amount?: number
        currency?: string
    }) => Promise<unknown>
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
        // payment.authorized arrives before payment.captured and may be out of order — log only.
        // Grant on capture / subscription charge. Never expose internals.
        const paymentPlanNote = payment?.notes?.plan ?? ''
        const isSkipPayment = isLaunchSkipPlan(paymentPlanNote)
        if ((event === 'payment.captured' || event === 'order.paid') && email && !isSkipPayment) {
            await effects.grantEntitlement({ email, tier: 'verified', razorpayPaymentId: paymentId, razorpayOrderId: orderId })
        }
        if (event === 'subscription.charged' && email && subscription?.id) {
            const plan = (subscription.notes?.plan === 'team' ? 'team' : 'pro') as 'pro' | 'team'
            await effects.grantEntitlement({ email, tier: plan, razorpayPaymentId: paymentId, razorpaySubscriptionId: subscription.id })
        }
        // Sponsor inventory: the same captured payment flips slot_orders created -> paid
        // (idempotent inside), so /sponsor/metrics occupancy and revenue read real numbers.
        if ((event === 'payment.captured' || event === 'order.paid') && orderId) {
            await effects.markSlotOrderPaid({ orderId, amount: payment?.amount, currency: payment?.currency })
            if (effects.finalizeLaunchSkipOrder) {
                await effects.finalizeLaunchSkipOrder({
                    orderId,
                    paymentId,
                    amount: payment?.amount,
                    currency: payment?.currency
                })
            }
        }
    } catch (err) {
        // The dedupe key was committed BEFORE the side effects, so returning the
        // error as-is would let Razorpay's retry hit the dedupe and skip the
        // effect forever (a paid slot stuck at 'created'). Remove the key first:
        // redelivery then reprocesses, and both effects are idempotent
        // (grantEntitlement upserts, markSponsorOrderPaid only flips 'created').
        // Cleanup is best-effort: the original failure still surfaces as 500.
        try {
            await effects.deletePaymentEvent(dedupeKey)
        } catch {
            effects.logWarn('webhook dedupe key cleanup failed')
        }
        throw err
    }
    return { status: 200, body: { ok: true } }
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
            // Development keeps the unsigned bypass (local tests, Razorpay CLI);
            // every other runtime refuses an unverifiable webhook (fail closed).
            allowUnsigned: process.env.NODE_ENV === 'development',
            effects: {
                connectDb: () => connectMongo(env.MONGODB_URI, env.MONGODB_DB),
                recordPaymentEvent,
                grantEntitlement,
                markSlotOrderPaid: (input) =>
                    markSponsorOrderPaid(getDb().collection<SlotOrderDoc>('slot_orders'), input),
                finalizeLaunchSkipOrder: (input) =>
                    finalizeLaunchSkipOrder(
                        {
                            orders: getDb().collection<LaunchSkipOrderDoc>('launch_skip_orders'),
                            submissions: getDb().collection('submissions')
                        },
                        input
                    ),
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
