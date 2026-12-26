/**
 * What was sold, to whom, and what may still be done with it: the buyer's recorded yes, the first
 * payment of each sale, and the two rules (14 days, stop any time) that read them.
 */
import { randomBytes } from 'node:crypto'
import { REFUND_DAYS, isMonthly, saleWords, type Product } from './sale-words'

type Row = Record<string, unknown>

export interface SalesCollection {
    findOne(filter: Row): Promise<Row | null>
    find(filter: Row): { toArray(): Promise<Row[]> }
    insertOne(doc: Row): Promise<unknown>
    updateOne(filter: Row, update: Row, options?: { upsert: boolean }): Promise<{ modifiedCount?: number }>
}

export interface SalesDb {
    collection(name: string): SalesCollection
}

/** Each yes, word for word. Kept at least three years: it is our proof, so nothing deletes it. */
export const CONSENTS_COLLECTION = 'sale_consents'

const DAY_MS = 24 * 60 * 60 * 1000

export async function saveConsent(
    db: { collection(name: string): Pick<SalesCollection, 'insertOne'> },
    sale: { product: Product; order: string; email: string; at: Date },
): Promise<void> {
    await db.collection(CONSENTS_COLLECTION).insertOne({ ...sale, words: saleWords(sale.product) })
}

/** Easy to read out: no 0/O or 1/I. */
export function newReference(): string {
    const letters = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
    const code = [...randomBytes(10)].map((byte) => letters[byte % letters.length]).join('')
    return `WK-${code.slice(0, 5)}-${code.slice(5)}`
}

/**
 * Writes the first payment on our copy of an order or subscription. Says true once per sale, so
 * the "you paid" email goes out once, however often the payment company repeats itself.
 */
export async function markPaid(
    rows: Pick<SalesCollection, 'updateOne'>,
    id: { orderId: string } | { subscriptionId: string },
    payment: { paymentId: string; paidAt: Date; currentEnd?: Date },
): Promise<boolean> {
    const { paymentId, paidAt, currentEnd } = payment
    if (currentEnd) {
        await rows.updateOne(id, { $set: { currentEnd, lastPaymentId: paymentId, lastPaidAt: paidAt } })
    }
    const first = await rows.updateOne({ ...id, paidAt: { $exists: false } }, { $set: { paymentId, paidAt } })
    return first.modifiedCount === 1
}

export type Purchase = {
    /** Which collection holds the row, and by which key. */
    store: 'payment_orders' | 'subscriptions' | 'slot_orders'
    order: string
    product: Product
    email: string
    status: string
    /** Undefined when an old entitlement proves payment but no trustworthy payment date survives. */
    paidAt?: Date
    /** Paise actually paid. Undefined means that no stored row or event supplies an amount. */
    amount?: number
    paymentId?: string
    /** The latest monthly charge, and the end of the month it paid for. */
    lastPaymentId?: string
    lastPaidAt?: Date
    currentEnd?: Date
    slotDate?: string
    stopAskedAt?: Date
    refundedAt?: Date
}

export const orderKey = (purchase: Pick<Purchase, 'store' | 'order'>): Row =>
    purchase.store === 'subscriptions' ? { subscriptionId: purchase.order } : { orderId: purchase.order }

const PRODUCTS = new Set(['verified', 'pro', 'team', 'launch-boost', 'newsletter'])

type PaymentProof = {
    paymentId?: string
    amount?: number
    paidAt?: Date
}

type PaymentEventRow = {
    type?: unknown
    orderId?: unknown
    subscriptionId?: unknown
    raw?: unknown
}

function eventProof(event: PaymentEventRow): Required<Pick<PaymentProof, 'paymentId'>> & PaymentProof | null {
    const raw = event.raw as {
        payload?: { payment?: { entity?: { id?: unknown; amount?: unknown; created_at?: unknown } } }
    } | undefined
    const entity = raw?.payload?.payment?.entity
    if (typeof entity?.id !== 'string') return null
    return {
        paymentId: entity.id,
        amount: typeof entity.amount === 'number' ? entity.amount : undefined,
        paidAt: typeof entity.created_at === 'number' && entity.created_at > 0
            ? new Date(entity.created_at * 1000) : undefined,
    }
}

/** A read-only reconstruction for rows written before paidAt was recorded. Nothing is written back. */
function oldProof(store: Purchase['store'], row: Row, events: PaymentEventRow[], entitlement: Row | null): PaymentProof {
    const id = String(row.subscriptionId ?? row.orderId)
    // The first charge is the sale; a later month of the same plan is not.
    const event = [...events].sort((a, b) => (eventProof(a)?.paidAt?.getTime() ?? Infinity) - (eventProof(b)?.paidAt?.getTime() ?? Infinity)).find((one) => {
        if (!['payment.captured', 'order.paid', 'subscription.charged'].includes(String(one.type))) return false
        return store === 'subscriptions'
            ? one.subscriptionId === id
            : store === 'payment_orders' && one.orderId === id
    })
    const fromEvent = event && eventProof(event)
    if (fromEvent) {
        return {
            paymentId: fromEvent.paymentId,
            amount: typeof row.amount === 'number' ? row.amount : fromEvent.amount,
            paidAt: fromEvent.paidAt,
        }
    }
    const matches = store === 'subscriptions'
        ? entitlement?.razorpaySubscriptionId === id
        : store === 'payment_orders' && entitlement?.razorpayOrderId === id
    return matches ? { paymentId: typeof entitlement?.razorpayPaymentId === 'string' ? entitlement.razorpayPaymentId : undefined } : {}
}

export function asPurchase(store: Purchase['store'], row: Row, proof: PaymentProof = {}): Purchase | null {
    const product = String(row.plan ?? row.slot ?? '')
    if (!PRODUCTS.has(product)) return null
    const paidAt = row.paidAt ?? row.conflictAt ?? proof.paidAt
    const date = (value: unknown) => (value instanceof Date ? value : undefined)
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
    return {
        store,
        order: String(row.subscriptionId ?? row.orderId),
        product: product as Product,
        email: String(row.email),
        status: String(row.status ?? ''),
        paidAt: date(paidAt),
        amount: typeof row.amount === 'number' ? row.amount : proof.amount,
        paymentId: text(row.paymentId) ?? proof.paymentId,
        lastPaymentId: text(row.lastPaymentId),
        lastPaidAt: date(row.lastPaidAt),
        currentEnd: date(row.currentEnd),
        slotDate: text(row.date),
        stopAskedAt: date(row.stopAskedAt),
        refundedAt: date(row.refundedAt),
    }
}

/** Everything one address has paid for, newest first; undated person-review purchases come last. */
export async function purchasesOf(db: SalesDb, email: string): Promise<Purchase[]> {
    const stores = ['payment_orders', 'subscriptions', 'slot_orders'] as const
    const rows = await Promise.all(stores.map(async (store) =>
        (await db.collection(store).find({ email }).toArray()).map((row) => ({ store, row }))))
    const flat = rows.flat()
    const undated = flat.filter(({ store, row }) => store !== 'slot_orders' && !((row.paidAt ?? row.conflictAt) instanceof Date))
    const idsOf = (field: 'orderId' | 'subscriptionId') => undated.map(({ row }) => row[field]).filter((id) => typeof id === 'string')
    const eventsOf = async (field: 'orderId' | 'subscriptionId') =>
        idsOf(field).length ? db.collection('payment_events').find({ [field]: { $in: idsOf(field) } }).toArray() : []
    const events = (await Promise.all([eventsOf('orderId'), eventsOf('subscriptionId')])).flat()
    const entitlement = undated.length ? await db.collection('entitlements').findOne({ email: email.toLowerCase() }) : null
    return flat.map(({ store, row }) => {
        const proof = !((row.paidAt ?? row.conflictAt) instanceof Date) && store !== 'slot_orders'
            ? oldProof(store, row, events, entitlement) : {}
        const rebuilt = asPurchase(store, row, proof)
        if (!rebuilt) return null
        // A date belongs in the result only when an event supplies it or the row already had it.
        const hasProof = Boolean(rebuilt.paymentId || (rebuilt.paidAt ?? proof.paidAt))
        return (row.paidAt ?? row.conflictAt) instanceof Date || hasProof ? rebuilt : null
    }).filter((purchase) => purchase !== null)
        .sort((a, b) => (b.paidAt?.getTime() ?? 0) - (a.paidAt?.getTime() ?? 0))
}

/** The last moment to ask: the end, in UTC, of the fourteenth day after paying. */
export function refundEnds(paidAt: Date): Date {
    const day = new Date(paidAt.getTime() + REFUND_DAYS * DAY_MS).toISOString().slice(0, 10)
    return new Date(`${day}T23:59:59.999Z`)
}

export type RefundVerdict = 'ok' | 'refunded' | 'late' | 'slot_started' | 'person'

/** `askedAt` is when the buyer pressed the button, not when they opened the email. */
export function refundVerdict(purchase: Purchase, askedAt: Date): RefundVerdict {
    if (purchase.refundedAt) return 'refunded'
    if (!purchase.paidAt) return 'person'
    // Paid for a day that was already sold: they got nothing, so there is no deadline.
    if (purchase.status === 'conflict') return 'ok'
    if (askedAt > refundEnds(purchase.paidAt)) return 'late'
    if (purchase.slotDate && askedAt >= new Date(`${purchase.slotDate}T00:00:00.000Z`)) return 'slot_started'
    return 'ok'
}

const ENDED = new Set(['cancelled', 'completed', 'expired', 'refunded'])

export const isRunning = (purchase: Purchase): boolean =>
    isMonthly(purchase.product) && !ENDED.has(purchase.status)

export type StopVerdict = 'ok' | 'stopped' | 'ended'

export function stopVerdict(purchase: Purchase): StopVerdict {
    if (!isRunning(purchase)) return 'ended'
    return purchase.stopAskedAt ? 'stopped' : 'ok'
}

/** The next charge, or the end of the paid month; an unknown payment date is never replaced by now. */
export function monthEnd(purchase: Purchase): Date {
    if (purchase.currentEnd) return purchase.currentEnd
    if (!purchase.paidAt) throw new Error('the payment date is not on record')
    const end = new Date(purchase.paidAt)
    end.setUTCMonth(end.getUTCMonth() + 1)
    return end
}
