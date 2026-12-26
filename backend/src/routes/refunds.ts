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
    refundedMail,
    sendSaleMail,
    slotConflictMail,
    stoppedMail,
    waitingMail,
    type SaleMail,
    type SendSaleMail,
} from '../utils/sale-mails'
import { priceOf, productLabel, rupees } from '../utils/sale-words'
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
    refund(paymentId: string, amount: number, reference: string): Promise<unknown>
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

function razorpayBack(): PayBack | null {
    if (!isPaymentsConfigured()) return null
    const rzp = getRazorpay()
    return {
        fetchPayment: (id) => rzp.payments.fetch(id) as ReturnType<PayBack['fetchPayment']>,
        refund: (id, amount, reference) => rzp.payments.refund(id, { amount, speed: 'normal', notes: { reference } }),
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
    expiresAt: Date
}

type Outcome = 'done' | 'waiting'

/** Pays one payment back in full, unless that has already happened. Throws when a person must look. */
async function moneyBack(pay: PayBack, paymentId: string | undefined, reference: string): Promise<number> {
    if (!paymentId) throw new Error('no payment id on record')
    const live = await pay.fetchPayment(paymentId)
    const amount = Number(live?.amount)
    if (live?.id !== paymentId || !(amount > 0)) throw new Error('payment not found')
    const already = live.amount_refunded ?? 0
    if (live.refund_status === 'full' || already >= amount) return amount
    if (live.status !== 'captured' || already > 0) throw new Error(`payment is ${live.status}, ${already} already refunded`)
    await pay.refund(paymentId, amount, reference)
    return amount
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
    const stale = held?.state === 'waiting' || (held?.state === 'working' && at.getTime() - (held.at as Date).getTime() > STALE_CLAIM_MS)
    if (!held || !stale) return held
    const took = await claims.updateOne({ _id, state: held.state, at: held.at }, { $set: { state: 'working', at } })
    return took.modifiedCount === 1 ? null : held
}

/** A paid conflict uses the ordinary per-payment claim and full-refund operation exactly once. */
export async function refundSponsorConflict(
    orderId: string,
    db: SalesDb,
    pay: PayBack | null = razorpayBack(),
    send: SendSaleMail = sendSaleMail,
    now: () => Date = () => new Date(),
): Promise<void> {
    const row = await db.collection('slot_orders').findOne({ orderId, status: 'conflict' })
    const sale = row && asPurchase('slot_orders', row)
    if (!sale) return
    const claims = db.collection(REFUND_CLAIMS_COLLECTION)
    const id = `refund:${sale.paymentId ?? sale.order}`
    const reference = newReference()
    const held = await takeClaim(db, now, id, {
        want: 'refund', reference, order: sale.order, product: sale.product, email: sale.email, askedAt: sale.paidAt,
    })
    if (held) return
    const claim = await claims.findOne({ _id: id })
    const keptReference = typeof claim?.reference === 'string' ? claim.reference : reference
    const askedAt = claim?.askedAt instanceof Date ? claim.askedAt : sale.paidAt
    const mail = async (letter: SaleMail): Promise<void> => {
        try {
            await send(letter)
        } catch (err) {
            apiLogger.error('sale mail failed', { subject: letter.subject, error: err instanceof Error ? err.message : 'Unknown' })
        }
    }
    /** Each letter goes out once, however often the refund is tried again. */
    const once = async (mark: 'conflictToldAt' | 'toldAt', letters: SaleMail[]): Promise<void> => {
        const first = await claims.updateOne({ _id: id, [mark]: { $exists: false } }, { $set: { [mark]: now() } })
        if (first.modifiedCount === 1) for (const letter of letters) await mail(letter)
    }
    await once('conflictToldAt', [slotConflictMail(sale, keptReference)])

    let amount: number
    try {
        if (!pay) throw new Error('payments are not set up')
        amount = await moneyBack(pay, sale.paymentId, keptReference)
    } catch (err) {
        const why = err instanceof Error ? err.message : JSON.stringify(err)
        await claims.updateOne({ _id: id }, { $set: { state: 'waiting', why } })
        await once('toldAt', [waitingMail(sale, 'refund', keptReference, askedAt), officerMail(`sponsor conflict ${sale.order} needs a person`, [
            `${sale.email} paid for ${productLabel(sale.product)} on ${String(sale.slotDate)}, but that day was taken first.`,
            `The automatic refund did not finish: ${why}. The full amount must be returned by hand within 7 working days of ${askedAt.toISOString()}. Reference: ${keptReference}.`,
        ])])
        return
    }

    const doneAt = now()
    await db.collection(sale.store).updateOne(orderKey(sale), { $set: { status: 'refunded', refundedAt: doneAt } })
    await claims.updateOne({ _id: id }, { $set: { state: 'done', doneAt, amount } })
    await mail(refundedMail(sale, rupees(amount), keptReference, askedAt, doneAt))
    await mail(officerMail(`sponsor conflict ${sale.order} refunded`, [
        `${sale.email} paid for ${productLabel(sale.product)} on ${String(sale.slotDate)}, but that day was taken first.`,
        `The full ${rupees(amount)} refund went through the ordinary payment refund path. Reference: ${keptReference}.`,
    ]))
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
        const askedAt = now()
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
        if (!(await withinDailyCaps(db, askedAt, [...caps, [`refund:${email}`, PER_ADDRESS_PER_DAY]]))) {
            return c.json({ error: 'rate_limited' }, 429)
        }
        const token = randomBytes(32).toString('hex')
        const ask: Ask = {
            _id: hashMagicToken(token),
            reference: newReference(),
            ...parsed.data,
            askedAt,
            expiresAt: new Date(askedAt.getTime() + LINK_DAYS * DAY_MS),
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
        price: priceOf(sale.product),
        paidAt: sale.paidAt,
        verdict: ask.want === 'stop' ? stopVerdict(sale) : refundVerdict(sale, ask.askedAt),
        refundEnds: refundEnds(sale.paidAt),
        endsOn: ask.want === 'stop' ? monthEnd(sale) : undefined,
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
        const { want, reference, askedAt } = ask
        const sale = (await purchasesOf(db, ask.email)).find((one) => one.order === parsed.data.order)
        if (!sale) return c.json({ error: 'order_not_found' }, 404)

        const id = want === 'stop' ? `stop:${sale.order}` : `refund:${sale.paymentId ?? sale.order}`
        const claims = db.collection(REFUND_CLAIMS_COLLECTION)
        const answer = (state: Outcome, ref: unknown = reference) =>
            c.json({ state, reference: ref, want, endsOn: want === 'stop' ? monthEnd(sale) : undefined })

        const verdict = want === 'stop' ? stopVerdict(sale) : refundVerdict(sale, askedAt)
        if (verdict === 'refunded' || verdict === 'stopped') {
            const made = await claims.findOne({ _id: id })
            return answer(made && made.state !== 'done' ? 'waiting' : 'done', made?.reference)
        }
        if (verdict !== 'ok') return c.json({ error: verdict }, 409)

        const held = await takeClaim(db, now, id, {
            want, reference, order: sale.order, product: sale.product, email: ask.email, askedAt,
        })
        if (held) return answer(held.state === 'done' ? 'done' : 'waiting', held.reference)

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

        const pay = resolvePay()
        const row = db.collection(sale.store)
        if (want === 'stop') {
            try {
                if (!pay) throw new Error('payments are not set up')
                // A charge taken after they pressed the button is not theirs to pay.
                const late = sale.lastPaidAt && sale.lastPaidAt > askedAt ? sale.lastPaymentId : undefined
                await pay.cancel(sale.order, !late)
                await row.updateOne(orderKey(sale), { $set: { stopAskedAt: askedAt } })
                if (late) await moneyBack(pay, late, reference)
            } catch (err) {
                return handOver('waiting', err instanceof Error ? err.message : JSON.stringify(err))
            }
            await claims.updateOne({ _id: id }, { $set: { state: 'done', doneAt: now() } })
            await mail(stoppedMail(sale, reference, askedAt))
            return answer('done')
        }

        // One change-of-mind refund per person for each product. A second one is a person's decision.
        const others = await claims.find({ email: ask.email, product: sale.product, want: 'refund' }).toArray()
        if (sale.status !== 'conflict' && others.some((other) => other._id !== id)) {
            return handOver('person', 'this address already had a refund for this product')
        }
        let amount: number
        try {
            if (!pay) throw new Error('payments are not set up')
            if (isRunning(sale)) {
                await pay.cancel(sale.order, false)
                await row.updateOne(orderKey(sale), { $set: { status: 'cancelled' } })
            }
            amount = await moneyBack(pay, sale.paymentId, reference)
        } catch (err) {
            return handOver('waiting', err instanceof Error ? err.message : JSON.stringify(err))
        }
        const doneAt = now()
        await row.updateOne(orderKey(sale), { $set: { status: 'refunded', refundedAt: doneAt } })
        if (sale.product === 'verified' || sale.product === 'pro' || sale.product === 'team') {
            await revoke({ email: sale.email, tier: sale.product, reason: 'refunded', razorpayPaymentId: sale.paymentId })
        }
        await claims.updateOne({ _id: id }, { $set: { state: 'done', doneAt, amount } })
        await mail(refundedMail(sale, rupees(amount), reference, askedAt, doneAt))
        return answer('done')
    })

    return router
}

export default createRefundsRouter()
