/**
 * Cancel or refund, open to everyone and without signing in:
 * - `POST /api/refunds/ask` takes an address and a wish, and emails that address one link. It
 *   never looks the address up, so its answer cannot tell a stranger who has paid.
 * - `POST /api/refunds/look` shows the holder of the link what that address bought.
 * - `POST /api/refunds/confirm` does it, once.
 *
 * The time that counts is when the button was pressed. Money moves only at `confirm`, and one
 * payment is paid back at most once: its row in `refund_claims` has the payment as its key.
 */
import { randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { rateLimitMiddleware } from '../middleware/security'
import { getSiteBase } from '../utils/email'
import { revokeEntitlement } from '../utils/entitlements'
import { validateEnv } from '../utils/env'
import { apiLogger } from '../utils/logger'
import { ensureMakerIndexes } from '../utils/maker-handle'
import { visitorKey, withinDailyCaps } from '../utils/maker-limits'
import { connectMongo, getDb } from '../utils/mongo'
import { getRazorpay, isPaymentsConfigured } from '../utils/razorpay'
import { getClientAddress } from '../utils/request'
import {
    complaintMail,
    linkMail,
    officerMail,
    paidPrice,
    refundedMail,
    sendSaleMail,
    slotConflictMail,
    stoppedMail,
    waitingMail,
    type SaleMail,
    type SendSaleMail,
} from '../utils/sale-mails'
import { productLabel, rupees } from '../utils/sale-words'
import {
    isRunning,
    monthEnd,
    asPurchase,
    newReference,
    orderKey,
    purchasesOf,
    refundEnds,
    refundVerdict,
    stopVerdict,
    type Purchase,
    type SalesDb,
} from '../utils/sales'

import { hashMagicToken } from './maker-auth'
import { makerSessionSecret } from './submit'

export const REFUND_REQUESTS_COLLECTION = 'refund_requests'
export const REFUND_CLAIMS_COLLECTION = 'refund_claims'
export const LINK_DAYS = 7
export const PER_ADDRESS_PER_DAY = 5
export const PER_VISITOR_PER_DAY = 10
/** So one visitor cannot use up someone else's five. */
export const PER_VISITOR_ADDRESS_PER_DAY = 3
/** After this a claim left half done, by a crash say, may be taken up again. */
export const STALE_CLAIM_MS = 2 * 60 * 1000

const DAY_MS = 24 * 60 * 60 * 1000

/** The payment company. Null while no keys are set: requests are then kept for a person. */
export type PayBack = {
    fetchPayment(paymentId: string): Promise<{
        id?: string
        status?: string
        amount?: number | string
        amount_refunded?: number | null
        refund_status?: string | null
    } | null>
    fetchRefunds(paymentId: string): Promise<RefundEntity[]>
    refund(paymentId: string, amount: number, reference: string): Promise<RefundEntity>
    cancel(subscriptionId: string, atMonthEnd: boolean): Promise<unknown>
}

export type RefundsDeps = {
    db?: () => Promise<SalesDb>
    pay?: () => PayBack | null
    send?: SendSaleMail
    revoke?: typeof revokeEntitlement
    now?: () => Date
    /** Retained for old callers: missing seller details never close an existing sale's remedies. */
    open?: () => boolean
    secret?: () => string
    rateLimitKeyPrefix?: string
}

export function razorpayBack(): PayBack | null {
    if (!isPaymentsConfigured()) return null
    const rzp = getRazorpay()
    return {
        fetchPayment: (id) => rzp.payments.fetch(id) as ReturnType<PayBack['fetchPayment']>,
        fetchRefunds: async (id) => {
            const listed = await rzp.payments.fetchMultipleRefund(id)
            return (listed.items ?? []) as RefundEntity[]
        },
        refund: (id, amount, reference) => rzp.payments.refund(id, {
            amount, speed: 'normal', receipt: reference, notes: { reference },
        }) as Promise<RefundEntity>,
        cancel: (id, atMonthEnd) => rzp.subscriptions.cancel(id, atMonthEnd),
    }
}

async function defaultDb(): Promise<SalesDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as SalesDb
}

const askSchema = z
    .object({
        email: z.string().trim().toLowerCase().email().max(254),
        order: z.string().trim().max(64).default(''),
        want: z.enum(['stop', 'refund', 'problem']),
        message: z.string().trim().max(4000).default(''),
    })
    .refine((ask) => ask.want !== 'problem' || ask.message !== '')

const tokenSchema = z.object({ token: z.string().regex(/^[0-9a-f]{64}$/) })
const confirmSchema = tokenSchema.extend({ order: z.string().min(1).max(64) })

type Ask = {
    _id: string
    reference: string
    email: string
    order: string
    want: 'stop' | 'refund' | 'problem'
    message: string
    askedAt: Date
    /** When this link was asked for, if an earlier unfinished request set askedAt. */
    pressedAt?: Date
    expiresAt: Date
}

/** The moment that counts for one sale: the first request, but only for what was paid by then. */
const askedFor = (ask: Ask, sale: Purchase): Date =>
    ask.pressedAt && sale.paidAt && sale.paidAt > ask.askedAt ? ask.pressedAt : ask.askedAt

type Outcome = 'done' | 'waiting' | 'sent'

export type RefundEntity = {
    id?: string
    payment_id?: string
    amount?: number | string
    status?: string
}

export type MoneyBack = {
    state: 'done' | 'sent'
    amount: number
    refundId?: string
}

type Claim = {
    _id: string
    want: 'stop' | 'refund'
    reference: string
    order: string
    product: Purchase['product']
    email: string
    askedAt?: Date
    askId?: string
    paymentId?: string
    refundId?: string
    amount?: number
    state: string
    at?: Date
    doneAt?: Date
    receiptAt?: Date
    receiptDue?: boolean
    stoppedAt?: Date
    stoppedDue?: boolean
    subscriptionCancelledAt?: Date
}

type RefundEffects = {
    db: SalesDb
    send: SendSaleMail
    revoke: typeof revokeEntitlement
    now: () => Date
}

const asClaim = (row: Record<string, unknown> | null): Claim | null => row as unknown as Claim | null
const errorText = (err: unknown): string => err instanceof Error ? err.message : JSON.stringify(err)

/**
 * A created refund is not a completed refund. Reuse the provider's records before every attempt;
 * the failed count is the stable receipt for the next attempt, including after a network timeout.
 */
async function moneyBack(pay: PayBack, paymentId: string | undefined): Promise<MoneyBack> {
    if (!paymentId) throw new Error('no payment id on record')
    const live = await pay.fetchPayment(paymentId)
    const amount = Number(live?.amount)
    if (live?.id !== paymentId || !(amount > 0)) throw new Error('payment not found')
    const refunds = await pay.fetchRefunds(paymentId)
    const full = refunds.filter((refund) => Number(refund.amount) === amount)
    const processed = full.find((refund) => refund.status === 'processed')
    if (processed) return { state: 'done', amount, refundId: processed.id }
    const pending = full.find((refund) => refund.status === 'pending')
    if (pending) return { state: 'sent', amount, refundId: pending.id }
    // Parts sent back by hand: while one of them is on its way, nothing is finished and nothing more is sent.
    if (refunds.some((refund) => refund.status === 'pending')) throw new Error('part of this payment is already on its way back')
    const already = Number(live.amount_refunded ?? 0)
    if (live.refund_status === 'full' || already >= amount) return { state: 'done', amount }
    if (live.status !== 'captured' || already > 0) throw new Error(`payment is ${live.status}, ${already} already refunded`)
    const failed = refunds.filter((refund) => refund.status === 'failed').length
    const made = await pay.refund(paymentId, amount, `wk-${paymentId}-${failed}`)
    if (made.status === 'pending') return { state: 'sent', amount, refundId: made.id }
    if (made.status === 'processed') return { state: 'done', amount, refundId: made.id }
    throw new Error(`refund ${made.id ?? 'without an id'} is ${made.status ?? 'unknown'}`)
}

/** Takes the one claim on this payment or plan. Null: it is ours. Otherwise what the other one is at. */
async function takeClaim(db: SalesDb, now: () => Date, _id: string, fields: Record<string, unknown>) {
    const claims = db.collection(REFUND_CLAIMS_COLLECTION)
    const at = now()
    try {
        await claims.insertOne({ _id, ...fields, state: 'working', at })
        return null
    } catch (err) {
        if ((err as { code?: unknown }).code !== 11000) throw err
    }
    const held = await claims.findOne({ _id })
    const stale = held?.state === 'waiting' ||
        (held?.state === 'working' && held.at instanceof Date && at.getTime() - held.at.getTime() > STALE_CLAIM_MS)
    if (!held || !stale) return held
    const took = await claims.updateOne({ _id, state: held.state, at: held.at }, { $set: { state: 'working', at } })
    return took.modifiedCount === 1 ? null : held
}

async function saleForClaim(db: SalesDb, claim: Claim | null): Promise<Purchase | null> {
    if (!claim) return null
    return (await purchasesOf(db, claim.email)).find((sale) => sale.order === claim.order) ?? null
}

async function saleForPayment(db: SalesDb, paymentId: string): Promise<Purchase | null> {
    for (const store of ['payment_orders', 'subscriptions', 'slot_orders'] as const) {
        for (const key of ['paymentId', 'lastPaymentId']) {
            const row = await db.collection(store).findOne({ [key]: paymentId })
            const sale = row && asPurchase(store, row)
            if (sale) return sale
        }
    }
    return null
}

/** Mark before sending and roll the mark back on failure, so a daily retry cannot duplicate a letter. */
async function mailOnce(
    effects: RefundEffects,
    claimId: string,
    mark: string,
    letter: SaleMail,
): Promise<void> {
    const claims = effects.db.collection(REFUND_CLAIMS_COLLECTION)
    const markedAt = effects.now()
    const took = await claims.updateOne({ _id: claimId, [mark]: { $exists: false } }, { $set: { [mark]: markedAt } })
    if (took.modifiedCount !== 1) return
    let ok = false
    try {
        ok = (await effects.send(letter)).ok
    } catch (err) {
        apiLogger.error('sale mail failed', { subject: letter.subject, error: errorText(err) })
    }
    if (!ok) await claims.updateOne({ _id: claimId, [mark]: markedAt }, { $unset: { [mark]: '' } })
}

/**
 * Settles the local effects of one full refund. Every step is repeatable and deliberately ordered:
 * access first, then the sale, then the claim, and finally one receipt. Without a claim this is a
 * manual Razorpay refund: repair the row and tier only, because there is no request to answer.
 */
export async function finishRefund(input: {
    db: SalesDb
    paymentId: string
    refundId?: string
    amount: number
    sale?: Purchase
    send?: SendSaleMail
    revoke?: typeof revokeEntitlement
    now?: () => Date
}): Promise<boolean> {
    const effects: RefundEffects = {
        db: input.db,
        send: input.send ?? sendSaleMail,
        revoke: input.revoke ?? revokeEntitlement,
        now: input.now ?? (() => new Date()),
    }
    if (!(input.amount > 0) || !Number.isFinite(input.amount)) throw new Error('refund amount is not known')
    const claims = input.db.collection(REFUND_CLAIMS_COLLECTION)
    const claim = asClaim(await claims.findOne({ _id: `refund:${input.paymentId}` })) ??
        asClaim(await claims.findOne({ paymentId: input.paymentId }))
    const sale = input.sale ?? await saleForClaim(input.db, claim) ?? await saleForPayment(input.db, input.paymentId)
    if (!sale) return false

    // "Stop" gives back one late charge. The plan's own end comes with the cancellation, not from here.
    const wholeSale = claim?.want !== 'stop'
    if (wholeSale && (sale.product === 'verified' || sale.product === 'pro' || sale.product === 'team')) {
        await effects.revoke({
            email: sale.email,
            tier: sale.product,
            reason: 'refunded',
            razorpayPaymentId: input.paymentId,
            razorpayRefundId: input.refundId,
            razorpaySubscriptionId: sale.store === 'subscriptions' ? sale.order : undefined,
            razorpayOrderId: sale.store === 'payment_orders' ? sale.order : undefined,
        })
    }
    const doneAt = claim?.doneAt instanceof Date ? claim.doneAt : effects.now()
    if (wholeSale && (claim || input.paymentId === sale.paymentId)) {
        // Sent back by hand, a monthly plan may still be charged, so its owner must still be able to stop it.
        const running = !claim && isRunning(sale)
        await input.db.collection(sale.store).updateOne(orderKey(sale), {
            $set: { refundedAt: sale.refundedAt ?? doneAt, ...(running ? {} : { status: 'refunded' }) },
        })
    }
    if (!claim) return true

    const needsReceipt = claim.state !== 'done' || claim.receiptDue === true
    await claims.updateOne({ _id: claim._id }, {
        $set: {
            state: 'done',
            doneAt,
            amount: input.amount,
            refundId: input.refundId ?? claim.refundId,
            paymentId: input.paymentId,
            receiptDue: true,
            ...(claim.want === 'stop' ? { stoppedDue: true } : {}),
        },
        $unset: { why: '' },
    })
    if (claim.askId) {
        await input.db.collection(REFUND_REQUESTS_COLLECTION).updateOne({ _id: claim.askId }, { $set: { state: 'done' } })
    }
    if (needsReceipt && claim.askedAt instanceof Date) {
        await mailOnce(effects, claim._id, 'receiptAt',
            refundedMail(sale, rupees(input.amount), claim.reference, claim.askedAt, doneAt))
        if (claim.want === 'stop' && (sale.paidAt || sale.currentEnd)) {
            await mailOnce(effects, claim._id, 'stoppedAt', stoppedMail(sale, claim.reference, claim.askedAt))
        }
    }
    return true
}

async function failClaim(
    effects: RefundEffects,
    claimId: string,
    sale: Purchase | null,
    why: string,
    state: 'waiting' | 'person' = 'waiting',
): Promise<void> {
    const claims = effects.db.collection(REFUND_CLAIMS_COLLECTION)
    const claim = asClaim(await claims.findOne({ _id: claimId }))
    if (!claim) return
    const first = await claims.updateOne(
        { _id: claimId, toldAt: { $exists: false } },
        { $set: { state, why, toldAt: effects.now() } },
    )
    if (first.modifiedCount !== 1) {
        await claims.updateOne({ _id: claimId }, { $set: { state, why } })
        return
    }
    if (!sale || !(claim.askedAt instanceof Date)) return
    // Failure leaves both the sale and its entitlement alone. Each side is told on this attempt only.
    try { await effects.send(waitingMail(sale, claim.want, claim.reference, claim.askedAt)) } catch { /* best effort */ }
    try {
        await effects.send(officerMail(`${claim.want} ${claim.reference} needs a person`, [
            `${claim.email} asked at ${claim.askedAt.toISOString()} for order ${claim.order}.`,
            `Why it did not finish by itself: ${why}. A refund is due within 7 working days of asking.`,
        ]))
    } catch { /* best effort */ }
}

/** A provider failure, not a timeout, changes a sent claim into the ordinary hand-over state. */
export async function failRefund(input: {
    db: SalesDb
    paymentId: string
    refundId?: string
    why: string
    sale?: Purchase
    send?: SendSaleMail
    revoke?: typeof revokeEntitlement
    now?: () => Date
}): Promise<void> {
    const claims = input.db.collection(REFUND_CLAIMS_COLLECTION)
    const claim = asClaim(await claims.findOne({ _id: `refund:${input.paymentId}` })) ??
        asClaim(await claims.findOne({ paymentId: input.paymentId }))
    // A late or old message must not undo a refund that arrived, or a newer attempt.
    if (!claim || claim.state === 'done' || (input.refundId && claim.refundId && input.refundId !== claim.refundId)) return
    await failClaim({
        db: input.db,
        send: input.send ?? sendSaleMail,
        revoke: input.revoke ?? revokeEntitlement,
        now: input.now ?? (() => new Date()),
    }, claim._id, input.sale ?? await saleForClaim(input.db, claim), input.why)
}

/** Goes on with one claim from wherever it stands. Every step may be repeated. */
async function runClaim(claimId: string, sale: Purchase, effects: RefundEffects & { pay: PayBack | null }): Promise<Outcome> {
    const { db, pay } = effects
    const claims = db.collection(REFUND_CLAIMS_COLLECTION)
    const stored = asClaim(await claims.findOne({ _id: claimId }))
    if (!stored) return 'waiting'
    let claim: Claim = stored
    if (claim.state === 'person') return 'waiting'

    if (claim.state === 'done') {
        if (claim.paymentId && claim.receiptDue && !claim.receiptAt && typeof claim.amount === 'number') {
            await finishRefund({ ...effects, paymentId: claim.paymentId, refundId: claim.refundId, amount: claim.amount, sale })
        } else if (claim.stoppedDue && !claim.stoppedAt && claim.askedAt && (sale.paidAt || sale.currentEnd)) {
            await mailOnce(effects, claimId, 'stoppedAt', stoppedMail(sale, claim.reference, claim.askedAt))
        }
        return 'done'
    }
    if (claim.paymentId && typeof claim.amount === 'number' && sale.refundedAt) {
        await finishRefund({ ...effects, paymentId: claim.paymentId, refundId: claim.refundId, amount: claim.amount, sale })
        return 'done'
    }
    if (!sale.paidAt) {
        await failClaim(effects, claimId, sale, 'the payment date is not on record', 'person')
        return 'waiting'
    }

    // Sent claims only inspect the attempt already made. They must never create another refund.
    if (claim.state === 'sent' && claim.paymentId) {
        if (!pay) {
            await failClaim(effects, claimId, sale, 'payments are not set up')
            return 'waiting'
        }
        const listed = await pay.fetchRefunds(claim.paymentId)
        const found = listed.find((refund) => claim.refundId && refund.id === claim.refundId) ??
            listed.find((refund) => Number(refund.amount) === claim.amount &&
                (refund.status === 'processed' || refund.status === 'pending' || refund.status === 'failed'))
        if (!found || Number(found.amount) !== claim.amount) {
            await failClaim(effects, claimId, sale, 'the full refund is not listed by the payment company')
            return 'waiting'
        }
        if (found.status === 'failed') {
            await failClaim(effects, claimId, sale, `refund ${found.id ?? ''} failed`)
            return 'waiting'
        }
        if (found.status === 'pending') return 'sent'
        if (found.status !== 'processed') {
            await failClaim(effects, claimId, sale, `refund is ${found.status ?? 'unknown'}`)
            return 'waiting'
        }
        await finishRefund({ ...effects, paymentId: claim.paymentId, refundId: found.id ?? claim.refundId, amount: claim.amount, sale })
        return 'done'
    }

    let back: MoneyBack | undefined
    try {
        if (!pay) throw new Error('payments are not set up')
        if (claim.want === 'stop') {
            const late = claim.paymentId ??
                (sale.lastPaidAt && sale.lastPaidAt > sale.paidAt && claim.askedAt && sale.lastPaidAt > claim.askedAt
                    ? sale.lastPaymentId : undefined)
            // stopAskedAt records that cancellation succeeded. In particular it precedes the refund.
            if (!sale.stopAskedAt) await pay.cancel(sale.order, !late)
            await db.collection(sale.store).updateOne(orderKey(sale), { $set: { stopAskedAt: claim.askedAt } })
            if (!late) {
                await claims.updateOne({ _id: claimId }, { $set: { state: 'done', doneAt: effects.now(), stoppedDue: true } })
                if (claim.askId) await db.collection(REFUND_REQUESTS_COLLECTION).updateOne({ _id: claim.askId }, { $set: { state: 'done' } })
                if (claim.askedAt) await mailOnce(effects, claimId, 'stoppedAt', stoppedMail(sale, claim.reference, claim.askedAt))
                return 'done'
            }
            await claims.updateOne({ _id: claimId }, { $set: { paymentId: late } })
            claim = { ...claim, paymentId: late }
        } else {
            if (isRunning(sale) && !claim.subscriptionCancelledAt) {
                await pay.cancel(sale.order, false)
                // Do not change the sale or tier while the refund itself is still pending.
                await claims.updateOne({ _id: claimId }, { $set: { subscriptionCancelledAt: effects.now() } })
            }
            if (claim.paymentId !== sale.paymentId) {
                await claims.updateOne({ _id: claimId }, { $set: { paymentId: sale.paymentId, at: effects.now() } })
            }
        }
        back = await moneyBack(pay, claim.want === 'stop' ? claim.paymentId : sale.paymentId)
    } catch (err) {
        await failClaim(effects, claimId, sale, errorText(err))
        return 'waiting'
    }
    const paymentId = claim.want === 'stop' ? claim.paymentId : sale.paymentId
    if (!paymentId) {
        await failClaim(effects, claimId, sale, 'no payment id on record')
        return 'waiting'
    }
    if (back.state === 'sent') {
        await claims.updateOne({ _id: claimId }, {
            $set: { state: 'sent', sentAt: effects.now(), refundId: back.refundId, amount: back.amount, paymentId },
            $unset: { why: '' },
        })
        return 'sent'
    }
    await finishRefund({ ...effects, paymentId, refundId: back.refundId, amount: back.amount, sale })
    return 'done'
}

/** The daily repair pass: interrupted claims, pending provider refunds and unsent receipts. */
export async function resumeDueRefunds(
    db: SalesDb,
    pay: PayBack | null = razorpayBack(),
    send: SendSaleMail = sendSaleMail,
    revoke: typeof revokeEntitlement = revokeEntitlement,
    now: () => Date = () => new Date(),
): Promise<void> {
    const claims = await db.collection(REFUND_CLAIMS_COLLECTION).find({}).toArray()
    for (const row of claims) {
        const claim = asClaim(row)
        if (!claim) continue
        const due = claim.state === 'sent' ||
            (claim.state === 'working' && claim.at instanceof Date && now().getTime() - claim.at.getTime() > STALE_CLAIM_MS) ||
            (claim.state === 'done' && ((claim.receiptDue === true && !(claim.receiptAt instanceof Date)) ||
                (claim.stoppedDue === true && !(claim.stoppedAt instanceof Date))))
        if (!due) continue
        try {
            const sale = await saleForClaim(db, claim)
            if (sale) await runClaim(claim._id, sale, { db, pay, send, revoke, now })
        } catch (err) {
            // One buyer's trouble must not hold up the others; the next run tries again.
            apiLogger.error('refund not resumed', { claim: claim._id, error: errorText(err) })
        }
    }
}

/** A paid conflict uses the ordinary per-payment claim and full-refund operation exactly once. */
export async function refundSponsorConflict(
    orderId: string,
    db: SalesDb,
    pay: PayBack | null = razorpayBack(),
    send: SendSaleMail = sendSaleMail,
    now: () => Date = () => new Date(),
): Promise<void> {
    const row = await db.collection('slot_orders').findOne({ orderId })
    const sale = row && asPurchase('slot_orders', row)
    if (!sale || (sale.status !== 'conflict' && sale.status !== 'refunded')) return
    const claims = db.collection(REFUND_CLAIMS_COLLECTION)
    const id = `refund:${sale.paymentId ?? sale.order}`
    const reference = newReference()
    const held = await takeClaim(db, now, id, {
        want: 'refund', reference, order: sale.order, product: sale.product, email: sale.email,
        askedAt: sale.paidAt, paymentId: sale.paymentId,
    })
    if (held && held.state !== 'done' && held.state !== 'sent') return
    const claim = asClaim(await claims.findOne({ _id: id }))
    const keptReference = claim?.reference ?? reference
    const effects = { db, pay, send, revoke: revokeEntitlement, now }
    await mailOnce(effects, id, 'conflictToldAt', slotConflictMail(sale, keptReference))
    const outcome = await runClaim(id, sale, effects)
    if (outcome === 'done' && sale.slotDate) {
        const amount = asClaim(await claims.findOne({ _id: id }))?.amount
        if (typeof amount === 'number') await mailOnce(effects, id, 'officerRefundedAt', officerMail(`sponsor conflict ${sale.order} refunded`, [
            `${sale.email} paid for ${productLabel(sale.product)} on ${sale.slotDate}, but that day was taken first.`,
            `The full ${rupees(amount)} refund went through the ordinary payment refund path. Reference: ${keptReference}.`,
        ]))
    }
}

export function createRefundsRouter(deps: RefundsDeps = {}): Hono {
    const resolveDb = deps.db ?? defaultDb
    const resolvePay = deps.pay ?? razorpayBack
    const send = deps.send ?? sendSaleMail
    const revoke = deps.revoke ?? revokeEntitlement
    const now = deps.now ?? (() => new Date())
    const secret = deps.secret ?? (() => makerSessionSecret(validateEnv()))

    const router = new Hono()
    router.use('/refunds/*', bodyLimit({ maxSize: 16 * 1024 }))
    router.use('/refunds/*', rateLimitMiddleware({ maxRequests: 10, windowSeconds: 60, keyPrefix: deps.rateLimitKeyPrefix ?? 'refunds' }))

    router.onError((err, c) => {
        apiLogger.error('refund request failed', { path: c.req.path, error: err.message })
        return c.json({ error: 'server_error' }, 500)
    })

    /** Mail is best effort: the record is already saved, and a failed letter must not undo it. */
    const mail = async (letter: SaleMail): Promise<boolean> => {
        try {
            return (await send(letter)).ok
        } catch (err) {
            apiLogger.error('sale mail failed', { subject: letter.subject, error: err instanceof Error ? err.message : 'Unknown' })
            return false
        }
    }

    router.post('/refunds/ask', async (c) => {
        const requestedAt = now()
        const parsed = askSchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'invalid_request' }, 400)
        const { email } = parsed.data
        const db = await resolveDb()
        // The daily caps need the unique index on their key.
        if (!(await ensureMakerIndexes(db))) return c.json({ error: 'server_error' }, 503)
        const visitor = visitorKey(getClientAddress(c), secret())
        const caps: Array<[string, number]> = visitor
            ? [[`refund:${visitor}:${email}`, PER_VISITOR_ADDRESS_PER_DAY], [`refund:${visitor}`, PER_VISITOR_PER_DAY]]
            : []
        if (!(await withinDailyCaps(db, requestedAt, [...caps, [`refund:${email}`, PER_ADDRESS_PER_DAY]]))) {
            return c.json({ error: 'rate_limited' }, 429)
        }
        // A fresh link after seven days must not move an unfinished request outside its 14 days.
        // Thirty days bounds this look-back; purchases after the original press are excluded below.
        const previous = parsed.data.want === 'refund'
            ? (await db.collection(REFUND_REQUESTS_COLLECTION).find({ email, want: 'refund' }).toArray())
                .filter((row) => row.state === 'asked' && row.askedAt instanceof Date &&
                    row.askedAt >= new Date(requestedAt.getTime() - 30 * DAY_MS))
                .sort((a, b) => (a.askedAt as Date).getTime() - (b.askedAt as Date).getTime())[0]
            : undefined
        const askedAt = previous?.askedAt instanceof Date ? previous.askedAt : requestedAt
        const token = randomBytes(32).toString('hex')
        const ask: Ask = {
            _id: hashMagicToken(token),
            reference: newReference(),
            ...parsed.data,
            askedAt,
            ...(previous ? { pressedAt: requestedAt } : {}),
            expiresAt: new Date(requestedAt.getTime() + LINK_DAYS * DAY_MS),
        }
        const problem = ask.want === 'problem'
        await db.collection(REFUND_REQUESTS_COLLECTION).insertOne({ ...ask, state: problem ? 'open' : 'asked' })
        const url = `${getSiteBase()}/cancel-or-refund/#token=${token}`
        const mailed = await mail(problem ? complaintMail(ask, url) : linkMail({ ...ask, want: ask.want as 'stop' | 'refund' }, url))
        if (problem) {
            await mail(officerMail(`new report ${ask.reference}`, [
                `From ${email}, order ${ask.order || 'not given'}. Confirm it within 48 hours and settle it within one month.`,
                ask.message,
            ]))
        }
        return c.json({ ok: true, reference: ask.reference, askedAt, mailed })
    })

    const findAsk = async (db: SalesDb, token: string): Promise<Ask | null> => {
        const ask = (await db.collection(REFUND_REQUESTS_COLLECTION).findOne({ _id: hashMagicToken(token) })) as Ask | null
        return ask && ask.expiresAt > now() ? ask : null
    }

    const view = (ask: Ask, sale: Purchase) => ({
        order: sale.order,
        name: productLabel(sale.product),
        price: paidPrice(sale),
        paidAt: sale.paidAt,
        verdict: sale.paidAt ? ask.want === 'stop' ? stopVerdict(sale) : refundVerdict(sale, askedFor(ask, sale)) : 'person',
        refundEnds: sale.paidAt ? refundEnds(sale.paidAt) : undefined,
        endsOn: ask.want === 'stop' && sale.paidAt ? monthEnd(sale) : undefined,
    })

    router.post('/refunds/look', async (c) => {
        const parsed = tokenSchema.safeParse(await c.req.json().catch(() => null))
        const db = await resolveDb()
        const ask = parsed.success ? await findAsk(db, parsed.data.token) : null
        if (!ask) return c.json({ error: 'invalid_or_expired_link' }, 401)
        const { want, reference, askedAt } = ask
        if (want === 'problem') return c.json({ want, reference, askedAt, order: ask.order, message: ask.message })
        const all = (await purchasesOf(db, ask.email)).filter((sale) => want === 'refund' || sale.store === 'subscriptions')
        const named = all.filter((sale) => sale.order === ask.order)
        return c.json({ want, reference, askedAt, purchases: (named.length ? named : all).map((sale) => view(ask, sale)) })
    })


    router.post('/refunds/confirm', async (c) => {
        const parsed = confirmSchema.safeParse(await c.req.json().catch(() => null))
        const db = await resolveDb()
        const ask = parsed.success ? await findAsk(db, parsed.data.token) : null
        if (!parsed.success || !ask || ask.want === 'problem') return c.json({ error: 'invalid_or_expired_link' }, 401)
        const { want, reference } = ask
        const sale = (await purchasesOf(db, ask.email)).find((one) => one.order === parsed.data.order)
        if (!sale) return c.json({ error: 'order_not_found' }, 404)
        const askedAt = askedFor(ask, sale)

        const id = want === 'stop' ? `stop:${sale.order}` : `refund:${sale.paymentId ?? sale.order}`
        const claims = db.collection(REFUND_CLAIMS_COLLECTION)
        const answer = (state: Outcome, ref: unknown = reference) =>
            c.json({ state, reference: ref, want, endsOn: want === 'stop' ? monthEnd(sale) : undefined })

        const effects = { db, pay: resolvePay(), send, revoke, now }
        const verdict = sale.paidAt ? want === 'stop' ? stopVerdict(sale) : refundVerdict(sale, askedAt) : 'person'
        const existing = asClaim(await claims.findOne({ _id: id }))
        // A refunded row does not prove that its claim, tier or receipt was finished.
        if (existing && (existing.state === 'sent' || existing.state === 'done' || sale.refundedAt)) {
            return answer(await runClaim(id, sale, effects), existing.reference)
        }
        if (verdict === 'refunded' || verdict === 'stopped') {
            // A stop that broke off after the cancellation still owes the late charge: go on from there.
            if (existing && existing.state !== 'done' && !(await takeClaim(db, now, id, {}))) {
                return answer(await runClaim(id, sale, effects), existing.reference)
            }
            return answer(existing && existing.state !== 'done' ? 'waiting' : 'done', existing?.reference)
        }
        if (verdict !== 'ok' && verdict !== 'person') return c.json({ error: verdict }, 409)

        const held = await takeClaim(db, now, id, {
            want, reference, order: sale.order, product: sale.product, email: ask.email, askedAt,
            askId: ask._id, paymentId: want === 'refund' ? sale.paymentId : undefined,
        })
        if (held) {
            if (held.state === 'sent' || held.state === 'done') {
                const current = asClaim(await claims.findOne({ _id: id }))
                return answer(await runClaim(id, sale, effects), current?.reference ?? held.reference)
            }
            return answer('waiting', held.reference)
        }

        const handOver = async (state: 'waiting' | 'person', why: string): Promise<Response> => {
            const first = await claims.updateOne({ _id: id, toldAt: { $exists: false } }, { $set: { state, why, toldAt: now() } })
            if (first.modifiedCount !== 1) await claims.updateOne({ _id: id }, { $set: { state, why } })
            else {
                await mail(waitingMail(sale, want, reference, askedAt))
                await mail(officerMail(`${want} ${reference} needs a person`, [
                    `${sale.email} asked at ${askedAt.toISOString()} to ${want === 'stop' ? 'stop' : 'get a refund for'} ${productLabel(sale.product)}, order ${sale.order}.`,
                    `Why it did not finish by itself: ${why}. A refund is due within 7 working days of asking.`,
                ]))
            }
            return answer('waiting')
        }

        // One change-of-mind refund per person for each product. A second one is a person's decision.
        const others = await claims.find({ email: ask.email, product: sale.product, want: 'refund' }).toArray()
        if (want === 'refund' && sale.status !== 'conflict' && others.some((other) => other._id !== id)) {
            return handOver('person', 'this address already had a refund for this product')
        }
        const current = asClaim(await claims.findOne({ _id: id }))
        return answer(await runClaim(id, sale, effects), current?.reference ?? reference)
    })

    return router
}

export default createRefundsRouter()
