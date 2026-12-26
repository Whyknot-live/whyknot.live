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
    paidAt: Date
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

export function asPurchase(store: Purchase['store'], row: Row): Purchase | null {
    const product = String(row.plan ?? row.slot ?? '')
    const paidAt = row.paidAt ?? row.conflictAt
    if (!PRODUCTS.has(product) || !(paidAt instanceof Date)) return null
    const date = (value: unknown) => (value instanceof Date ? value : undefined)
    const text = (value: unknown) => (typeof value === 'string' ? value : undefined)
    return {
        store,
        order: String(row.subscriptionId ?? row.orderId),
        product: product as Product,
        email: String(row.email),
        status: String(row.status ?? ''),
        paidAt,
        paymentId: text(row.paymentId),
        lastPaymentId: text(row.lastPaymentId),
        lastPaidAt: date(row.lastPaidAt),
        currentEnd: date(row.currentEnd),
        slotDate: text(row.date),
        stopAskedAt: date(row.stopAskedAt),
        refundedAt: date(row.refundedAt),
    }
}

/** Everything one address has paid for, newest first. */
export async function purchasesOf(db: SalesDb, email: string): Promise<Purchase[]> {
    const stores = ['payment_orders', 'subscriptions', 'slot_orders'] as const
    const found = await Promise.all(
        stores.map(async (store) => {
            const rows = await db.collection(store).find({ email }).toArray()
            return rows.map((row) => asPurchase(store, row))
        }),
    )
    return found
        .flat()
        .filter((purchase) => purchase !== null)
        .sort((a, b) => b.paidAt.getTime() - a.paidAt.getTime())
}

/** The last moment to ask: the end, in UTC, of the fourteenth day after paying. */
export function refundEnds(paidAt: Date): Date {
    const day = new Date(paidAt.getTime() + REFUND_DAYS * DAY_MS).toISOString().slice(0, 10)
    return new Date(`${day}T23:59:59.999Z`)
}

export type RefundVerdict = 'ok' | 'refunded' | 'late' | 'slot_started'

/** `askedAt` is when the buyer pressed the button, not when they opened the email. */
export function refundVerdict(purchase: Purchase, askedAt: Date): RefundVerdict {
    if (purchase.refundedAt) return 'refunded'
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

/** The next charge, or the end of the paid month: one month on when the payment company has not said. */
export function monthEnd(purchase: Purchase): Date {
    if (purchase.currentEnd) return purchase.currentEnd
    const end = new Date(purchase.paidAt)
    end.setUTCMonth(end.getUTCMonth() + 1)
    return end
}
