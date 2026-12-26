import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { markSponsorOrderPaid, type SlotOrderDoc, type SlotOrderStore } from '../routes/sponsor'
import { refundSponsorConflict, type PayBack } from '../routes/refunds'
import type { SaleMail } from '../utils/sale-mails'
import type { SalesDb } from '../utils/sales'
import { fakeDb } from '../tests/fake-db'

describe('a sponsor who paid for a day already taken', () => {
    it('hears about the conflict, tells the officer and gets the full payment back once', async () => {
        const fake = fakeDb({
            slot_orders: [{
                orderId: 'slot_2',
                email: 'buyer@example.com',
                slot: 'launch-boost',
                date: '2026-12-20',
                url: 'https://example.com',
                amount: 250000,
                currency: 'INR',
                status: 'created',
                createdAt: new Date('2026-12-01T00:00:00Z'),
            }],
        })
        const db = fake as unknown as SalesDb
        const rows = db.collection('slot_orders')
        const store: SlotOrderStore = {
            findOne: async (filter) => (await rows.findOne(filter)) as unknown as SlotOrderDoc | null,
            updateOne: async (filter, update) => {
                if (filter.status === 'created' && (update.$set as { status?: unknown }).status === 'paid') {
                    throw Object.assign(new Error('date taken'), { code: 11000 })
                }
                const result = await rows.updateOne(filter, update)
                return { matchedCount: result.modifiedCount ?? 0 }
            },
        }
        const refunds: Array<[string, number]> = []
        const made: Array<{ id: string; payment_id: string; amount: number; status: string }> = []
        const pay: PayBack = {
            fetchPayment: async (id) => ({ id, status: 'captured', amount: 250000, amount_refunded: 0 }),
            fetchRefunds: async () => made,
            refund: async (id, amount) => {
                refunds.push([id, amount])
                const one = { id: `rfnd_${id}`, payment_id: id, amount, status: 'processed' }
                made.push(one)
                return one
            },
            cancel: async () => { throw new Error('a slot has no subscription') },
        }
        const mails: SaleMail[] = []
        const send = async (mail: SaleMail) => { mails.push(mail); return { ok: true } }
        const now = () => new Date('2026-12-10T12:00:00Z')
        const paid = await markSponsorOrderPaid(store, {
            orderId: 'slot_2',
            amount: 250000,
            currency: 'INR',
            paymentId: 'pay_2',
            onConflict: (orderId) => refundSponsorConflict(orderId, db, pay, send, now),
        })
        assert.equal(paid, false)
        assert.deepEqual(refunds, [['pay_2', 250000]])
        const buyer = mails.find((mail) => mail.to === 'buyer@example.com' && mail.subject.includes('already taken'))
        assert.ok(buyer)
        const words = buyer.lines.join(' ')
        assert.match(words, /day was taken a moment before/)
        assert.match(words, /full amount comes back/i)
        assert.match(words, /Questions:/)
        assert.ok(mails.some((mail) => mail.subject === 'WhyKnot: sponsor conflict slot_2 refunded'))
        assert.equal((await rows.findOne({ orderId: 'slot_2' }))?.status, 'refunded')
        assert.equal(fake.stores.refund_claims.length, 1)
        await refundSponsorConflict('slot_2', db, pay, send, now)
        assert.equal(refunds.length, 1)
    })

    it('writes each letter once while the refund keeps failing', async () => {
        const fake = fakeDb({
            slot_orders: [{ orderId: 'slot_3', email: 'buyer@example.com', slot: 'launch-boost', date: '2026-12-20', amount: 250000, currency: 'INR', status: 'conflict', paidAt: new Date('2026-12-10T12:00:00Z'), paymentId: 'pay_3', createdAt: new Date('2026-12-01T00:00:00Z') }],
        })
        const mails: SaleMail[] = []
        const send = async (mail: SaleMail) => { mails.push(mail); return { ok: true } }
        for (let i = 0; i < 3; i += 1) await refundSponsorConflict('slot_3', fake as unknown as SalesDb, null, send, () => new Date(Date.parse('2026-12-10T12:00:00Z') + i * 3_600_000))
        assert.equal(mails.length, 3, mails.map((mail) => mail.subject).join(' | '))
        assert.equal(new Set(mails.map((mail) => mail.subject)).size, 3)
    })
})
