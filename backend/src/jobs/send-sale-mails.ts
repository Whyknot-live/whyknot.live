/**
 * The money emails nobody presses a button for. Run it once a day: `bun src/jobs/send-sale-mails.ts`.
 * - refunds that broke off or were still on their way, and their letters;
 * - "you paid" emails that did not leave the first time;
 * - the six-month reminder of a running monthly plan;
 * - a warning to the grievance officer before a report's 48 hours, and its month, run out.
 * Each letter is marked before it counts as sent, so a second run on the same day sends nothing twice.
 */
import { validateEnv } from '../utils/env'
import { closeMongo, connectMongo, getDb } from '../utils/mongo'
import { mailPaid } from '../routes/payments'
import { REFUND_REQUESTS_COLLECTION, razorpayBack, resumeDueRefunds } from '../routes/refunds'
import { moment, officerMail, reminderMail, sendSaleMail, type SaleMail, type SendSaleMail } from '../utils/sale-mails'
import { asPurchase, isRunning, orderKey, type Purchase, type SalesDb } from '../utils/sales'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const REMIND_AFTER_MONTHS = 6

/** How old an open report is when the officer is warned: a day before each limit runs out. */
const WARNINGS = [
    { mark: 'warned48h', after: DAY_MS, limit: '48 hours to confirm it' },
    { mark: 'warnedMonth', after: 25 * DAY_MS, limit: 'one month to settle it' },
] as const

export async function sendDueSaleMails(db: SalesDb, now: Date, send: SendSaleMail = sendSaleMail): Promise<number> {
    let sent = 0
    /** Marks first and takes the mark back if the letter did not leave. */
    const once = async (store: string, key: Record<string, unknown>, mark: string, letter: SaleMail) => {
        const rows = db.collection(store)
        const took = await rows.updateOne({ ...key, [mark]: { $exists: false } }, { $set: { [mark]: now } })
        if (took.modifiedCount !== 1) return
        const ok = await send(letter).then((result) => result.ok, () => false)
        if (ok) sent += 1
        else await rows.updateOne(key, { $unset: { [mark]: '' } })
    }

    const missed = { paidAt: { $gte: new Date(now.getTime() - 60 * DAY_MS) }, paidMailAt: { $exists: false } }
    const receipts: Array<{ store: Purchase['store']; sale: Purchase; paidAt: Date }> = []
    for (const store of ['payment_orders', 'subscriptions', 'slot_orders'] as const) {
        for (const row of await db.collection(store).find(missed).toArray()) {
            const sale = asPurchase(store, row)
            if (!sale?.paidAt || sale.refundedAt) continue
            receipts.push({ store, sale, paidAt: sale.paidAt })
        }
    }
    receipts.sort((a, b) => a.paidAt.getTime() - b.paidAt.getTime())
    for (const { store, sale } of receipts.slice(0, 100)) {
        await mailPaid(store, orderKey(sale) as { orderId: string }, db, send)
        sent += 1
    }

    const halfYearAgo = new Date(now)
    halfYearAgo.setUTCMonth(halfYearAgo.getUTCMonth() - REMIND_AFTER_MONTHS)
    const old = { paidAt: { $lte: halfYearAgo }, remindedAt: { $exists: false } }
    for (const row of await db.collection('subscriptions').find(old).toArray()) {
        const sale = asPurchase('subscriptions', row)
        if (!sale || !isRunning(sale) || sale.stopAskedAt) continue
        await once('subscriptions', orderKey(sale), 'remindedAt', reminderMail(sale))
    }

    for (const { mark, after, limit } of WARNINGS) {
        const due = { want: 'problem', state: 'open', askedAt: { $lte: new Date(now.getTime() - after) }, [mark]: { $exists: false } }
        for (const report of await db.collection(REFUND_REQUESTS_COLLECTION).find(due).toArray()) {
            await once(REFUND_REQUESTS_COLLECTION, { _id: report._id }, mark, officerMail(`report ${String(report.reference)} is due`, [
                `It came in on ${moment(report.askedAt as Date)} from ${String(report.email)}. You have ${limit}, counted from then.`,
                String(report.message),
            ]))
        }
    }
    return sent
}

if (import.meta.main) {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    await resumeDueRefunds(getDb() as unknown as SalesDb, razorpayBack())
    console.info(`sale emails sent: ${await sendDueSaleMails(getDb() as unknown as SalesDb, new Date())}`)
    await closeMongo()
}
