import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createRefundsRouter, PER_ADDRESS_PER_DAY, PER_VISITOR_ADDRESS_PER_DAY, STALE_CLAIM_MS, failRefund, finishRefund, resumeDueRefunds, type PayBack, type RefundEntity } from '../routes/refunds'
import { mailPaid } from '../routes/payments'
import { sendDueSaleMails } from '../jobs/send-sale-mails'
import type { SaleMail } from '../utils/sale-mails'
import { agreedTo, saleWords } from '../utils/sale-words'
import { markPaid, refundEnds, type SalesDb } from '../utils/sales'
import { isCheckoutOpen } from '../utils/checkout'
import { planChargesOurPrice } from '../utils/razorpay'
import { SELLER_FIELDS, missingSellerDetails } from '../utils/seller'
import { fakeDb } from './fake-db'
import { EXAMPLE_SELLER, withSeller } from './seller-example'

const PAID = new Date('2026-12-01T10:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const BUYER = 'buyer@example.com'
let run = 0

function shop(rows: Record<string, Array<Record<string, unknown>>>, at = '2026-12-10T12:00:00Z') {
    const db = fakeDb(rows)
    const mails: SaleMail[] = []
    const calls: string[] = []
    const revoked: string[] = []
    const refunded = new Set<string>()
    const remoteRefunds: RefundEntity[] = []
    const state = { now: new Date(at), down: false, configured: true, mailUp: true, sellerMissing: false, refundStatus: 'processed' as 'processed' | 'pending' | 'failed' }
    const pay: PayBack = {
        fetchPayment: async (id) => {
            if (state.down) throw new Error('timeout')
            return { id, status: refunded.has(id) ? 'refunded' : 'captured', amount: 149900, amount_refunded: refunded.has(id) ? 149900 : 0 }
        },
        fetchRefunds: async () => {
            if (state.down) throw new Error('timeout')
            return remoteRefunds
        },
        refund: async (id, amount, reference) => {
            calls.push(`refund ${id} ${amount} ${reference}`)
            const made = { id: `rfnd_${id}_${remoteRefunds.length}`, payment_id: id, amount, status: state.refundStatus }
            remoteRefunds.push(made)
            if (state.refundStatus === 'processed') refunded.add(id)
            return made
        },
        cancel: async (id, atMonthEnd) => {
            if (state.down) throw new Error('timeout')
            calls.push(`cancel ${id} ${atMonthEnd ? 'month end' : 'now'}`)
        },
    }
    const router = createRefundsRouter({
        db: async () => db as unknown as SalesDb,
        pay: () => (state.configured ? pay : null),
        send: async (letter) => { mails.push(letter); return { ok: state.mailUp } },
        revoke: async ({ tier }) => { revoked.push(tier) },
        now: () => state.now,
        open: () => !state.sellerMissing,
        secret: () => 'x'.repeat(32),
        rateLimitKeyPrefix: `refunds-${(run += 1)}`,
    })
    const post = async (path: string, body: unknown, ip = '203.0.113.1') => {
        const res = await router.request(`/refunds/${path}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify(body),
        })
        return { status: res.status, body: (await res.json()) as Record<string, never> & { purchases: Array<Record<string, unknown>> } }
    }
    const token = () => /#token=([0-9a-f]{64})/.exec(mails.map((m) => m.lines.join(' ')).join(' ').split('Confirm').at(-1) ?? '')?.[1] ?? ''
    const askFor = async (want: string, email = BUYER, extra = {}) => {
        const from = mails.length
        const res = await post('ask', { email, want, ...extra })
        return { ...res, token: /#token=([0-9a-f]{64})/.exec(mails[from]?.lines.join(' ') ?? '')?.[1] ?? token() }
    }
    return { db, mails, calls, revoked, state, post, askFor, pay, remoteRefunds }
}

const order = (over = {}) => ({ orderId: 'order_1', email: BUYER, plan: 'verified', status: 'paid', paidAt: PAID, paymentId: 'pay_1', amount: 299900, ...over })
const plan = (over = {}) => ({ subscriptionId: 'sub_1', email: BUYER, plan: 'pro', status: 'active', paidAt: PAID, paymentId: 'pay_s1', currentEnd: new Date('2027-01-01T10:00:00Z'), ...over })

const savedProxy = process.env.TRUST_PROXY_FORWARDED
before(() => { process.env.TRUST_PROXY_FORWARDED = '1' })
after(() => { if (savedProxy === undefined) delete process.env.TRUST_PROXY_FORWARDED; else process.env.TRUST_PROXY_FORWARDED = savedProxy })
withSeller({ before, after })

describe('asking tells a stranger nothing', () => {
    it('gives a buyer and an unknown address the same answer, the same mail and the same work', async () => {
        const seen = []
        for (const email of [BUYER, 'nobody@example.com']) {
            const s = shop({ payment_orders: [order()] })
            const touched: string[] = []
            const real = s.db.collection
            s.db.collection = (name: string) => { touched.push(name); return real(name) }
            const { status, body } = await s.askFor('refund', email, { order: 'order_1' })
            seen.push({
                status, keys: Object.keys(body), mailed: body.mailed, touched,
                mail: s.mails.map((m) => [m.subject, ...m.lines].join('|').replace(/[0-9a-f]{64}|WK-\w+-\w+/g, '')),
            })
        }
        assert.deepEqual(seen[0], seen[1])
        assert.ok(!seen[0].touched.includes('payment_orders'), 'the order table is not even read')
    })

    it('stores no token, only its hash', async () => {
        const s = shop({})
        const { token } = await s.askFor('refund')
        assert.match(token, /^[0-9a-f]{64}$/)
        assert.ok(!JSON.stringify(s.db.stores).includes(token))
    })

    it('stops one visitor before the address is used up, and one address whoever asks', async () => {
        const s = shop({})
        const from = async (ip: string) => (await s.post('ask', { email: BUYER, want: 'refund' }, ip)).status
        for (let i = 0; i < PER_VISITOR_ADDRESS_PER_DAY; i += 1) assert.equal(await from('203.0.113.1'), 200)
        assert.equal(await from('203.0.113.1'), 429)
        for (let i = PER_VISITOR_ADDRESS_PER_DAY; i < PER_ADDRESS_PER_DAY; i += 1) assert.equal(await from(`203.0.113.${i + 10}`), 200)
        assert.equal(await from('203.0.113.99'), 429)
        assert.equal(s.mails.length, PER_ADDRESS_PER_DAY)
    })

    it('keeps the request and its time even when the mail does not leave', async () => {
        const s = shop({})
        s.state.mailUp = false
        const { status, body } = await s.askFor('refund')
        assert.deepEqual([status, body.mailed], [200, false])
        assert.equal(s.db.stores.refund_requests.length, 1)
    })
})

describe('money moves only from the emailed link, and once', () => {
    it('does nothing for a wrong, missing or expired link', async () => {
        const s = shop({ payment_orders: [order()] })
        const { token } = await s.askFor('refund')
        for (const bad of ['', 'f'.repeat(64), token.toUpperCase()]) {
            assert.equal((await s.post('confirm', { token: bad, order: 'order_1' })).status, 401)
            assert.equal((await s.post('look', { token: bad })).status, 401)
        }
        s.state.now = new Date(s.state.now.getTime() + 7 * DAY)
        assert.equal((await s.post('confirm', { token, order: 'order_1' })).status, 401)
        assert.deepEqual(s.calls, [])
    })

    it('cannot refund somebody else\'s order', async () => {
        const s = shop({ payment_orders: [order(), order({ orderId: 'order_2', email: 'other@example.com', paymentId: 'pay_2' })] })
        const { token } = await s.askFor('refund')
        assert.equal((await s.post('confirm', { token, order: 'order_2' })).status, 404)
        assert.deepEqual(s.calls, [])
    })

    it('pays back once for twenty presses at the same moment, over three links', async () => {
        const s = shop({ payment_orders: [order()] })
        const links = [await s.askFor('refund'), await s.askFor('refund'), await s.askFor('refund')]
        const all = await Promise.all(Array.from({ length: 20 }, (_, i) =>
            s.post('confirm', { token: links[i % 3].token, order: 'order_1' }, `198.51.100.${i}`)))
        assert.ok(all.every((r) => r.status === 200))
        assert.deepEqual(s.calls, ['refund pay_1 149900 wk-pay_1-0'])
        assert.deepEqual(s.revoked, ['verified'])
        assert.equal(s.mails.filter((m) => m.subject.includes('refund is on its way')).length, 1)
        const again = await s.post('confirm', { token: links[0].token, order: 'order_1' })
        assert.equal(again.body.state, 'done')
        assert.equal(s.calls.length, 1)
    })

    it('finishes a refund the payment company had already made when we crashed', async () => {
        const s = shop({ payment_orders: [order()], refund_claims: [] })
        const { token } = await s.askFor('refund')
        await s.post('confirm', { token, order: 'order_1' })
        Object.assign(s.db.stores.payment_orders[0], { refundedAt: undefined, status: 'paid' })
        s.db.stores.refund_claims[0].state = 'working'
        assert.equal((await s.post('confirm', { token, order: 'order_1' })).body.state, 'waiting')
        s.state.now = new Date(s.state.now.getTime() + STALE_CLAIM_MS + 1)
        assert.equal((await s.post('confirm', { token, order: 'order_1' })).body.state, 'done')
        assert.equal(s.calls.length, 1)
    })

    it('keeps the request for a person when the payment company is down or not set up, and can be pressed again', async () => {
        const s = shop({ subscriptions: [plan()] })
        const { token } = await s.askFor('refund')
        s.state.down = true
        assert.equal((await s.post('confirm', { token, order: 'sub_1' })).body.state, 'waiting')
        assert.equal((await s.post('confirm', { token, order: 'sub_1' })).body.state, 'waiting')
        assert.equal(s.mails.filter((m) => m.to === EXAMPLE_SELLER.officerEmail).length, 1, 'the officer is told once')
        s.state.down = false
        assert.equal((await s.post('confirm', { token, order: 'sub_1' })).body.state, 'done')
        assert.deepEqual(s.calls, ['cancel sub_1 now', 'refund pay_s1 149900 wk-pay_s1-0'])

        const off = shop({ payment_orders: [order()] })
        off.state.configured = false
        assert.equal((await off.post('confirm', { token: (await off.askFor('refund')).token, order: 'order_1' })).body.state, 'waiting')
        assert.deepEqual(off.calls, [])
    })

    it('leaves a second change of mind for the same product to a person', async () => {
        const s = shop({ payment_orders: [order(), order({ orderId: 'order_9', paymentId: 'pay_9' })] })
        const { token } = await s.askFor('refund')
        assert.equal((await s.post('confirm', { token, order: 'order_1' })).body.state, 'done')
        for (let i = 0; i < 2; i += 1) assert.equal((await s.post('confirm', { token, order: 'order_9' })).body.state, 'waiting')
        assert.deepEqual(s.calls, ['refund pay_1 149900 wk-pay_1-0'])
    })
})

describe('the 14 days count from the press', () => {
    const press = async (at: Date, openedLater = 0) => {
        const s = shop({ payment_orders: [order()] }, at.toISOString())
        const { token } = await s.askFor('refund')
        s.state.now = new Date(at.getTime() + openedLater)
        return { s, look: await s.post('look', { token }), done: await s.post('confirm', { token, order: 'order_1' }) }
    }
    it('accepts the last second, confirmed six days later', async () => {
        const { done } = await press(refundEnds(PAID), 6 * DAY)
        assert.equal(done.body.state, 'done')
    })
    it('refuses one millisecond after', async () => {
        const { s, look, done } = await press(new Date(refundEnds(PAID).getTime() + 1))
        assert.equal(look.body.purchases[0].verdict, 'late')
        assert.deepEqual([done.status, done.body.error], [409, 'late'])
        assert.deepEqual(s.calls, [])
    })
    it('refunds a sponsored slot only before its day starts', async () => {
        for (const [at, want] of [['2026-12-09T23:59:59.999Z', 200], ['2026-12-10T00:00:00.000Z', 409]] as const) {
            const s = shop({ slot_orders: [{ orderId: 'slot_1', email: BUYER, slot: 'launch-boost', date: '2026-12-10', status: 'paid', paidAt: PAID, paymentId: 'pay_x' }] }, at)
            assert.equal((await s.post('confirm', { token: (await s.askFor('refund')).token, order: 'slot_1' })).status, want, at)
        }
    })
})

describe('stopping a plan', () => {
    it('stops at the end of the month, keeps the plan until then and moves no money', async () => {
        const s = shop({ subscriptions: [plan()], payment_orders: [order()] })
        const { token } = await s.askFor('stop')
        const { body } = await s.post('look', { token })
        assert.deepEqual(body.purchases.map((p) => p.order), ['sub_1'], 'only plans can be stopped')
        const done = await s.post('confirm', { token, order: 'sub_1' })
        assert.deepEqual([done.body.state, done.body.endsOn], ['done', '2027-01-01T10:00:00.000Z'])
        assert.deepEqual(s.calls, ['cancel sub_1 month end'])
        assert.deepEqual(s.revoked, [])
        await s.post('confirm', { token, order: 'sub_1' })
        assert.equal(s.calls.length, 1)
    })
    it('pays back a charge taken between the press and the link', async () => {
        const s = shop({ subscriptions: [plan()] }, '2026-12-31T10:00:00Z')
        const { token } = await s.askFor('stop')
        await markPaid(s.db.collection('subscriptions'), { subscriptionId: 'sub_1' }, {
            paymentId: 'pay_s2', paidAt: new Date('2027-01-01T10:00:00Z'), currentEnd: new Date('2027-02-01T10:00:00Z'),
        })
        s.state.now = new Date('2027-01-02T10:00:00Z')
        assert.equal((await s.post('confirm', { token, order: 'sub_1' })).body.state, 'done')
        assert.deepEqual(s.calls, ['cancel sub_1 now', 'refund pay_s2 149900 wk-pay_s2-0'])
    })
})

describe('reporting a problem', () => {
    it('gives a ticket, tells the officer, and never mails the typed words to the typed address', async () => {
        const s = shop({})
        assert.equal((await s.post('ask', { email: BUYER, want: 'problem' })).status, 400)
        const { body, token } = await s.askFor('problem', BUYER, { message: 'Buy pills at evil.example' })
        assert.match(String(body.reference), /^WK-/)
        const mine = s.mails.find((m) => m.to === BUYER)!
        assert.ok(mine.lines.join(' ').includes(String(body.reference)))
        assert.ok(!mine.lines.join(' ').includes('pills'))
        assert.equal((await s.post('look', { token })).body.message, 'Buy pills at evil.example')
        assert.equal((await s.post('confirm', { token, order: 'x' })).status, 401)
        assert.ok(s.mails.some((m) => m.to === EXAMPLE_SELLER.officerEmail && m.lines.join(' ').includes('pills')))

        const db = s.db as unknown as SalesDb
        const send = async (letter: SaleMail) => { s.mails.push(letter); return { ok: true } }
        assert.equal(await sendDueSaleMails(db, new Date(s.state.now.getTime() + DAY - 1), send), 0)
        assert.equal(await sendDueSaleMails(db, new Date(s.state.now.getTime() + DAY), send), 1)
        assert.equal(await sendDueSaleMails(db, new Date(s.state.now.getTime() + DAY), send), 0)
        assert.equal(await sendDueSaleMails(db, new Date(s.state.now.getTime() + 25 * DAY), send), 1)
    })
})

describe('the emails after paying', () => {
    it('retries receipts for 60 days, oldest first, at most 100 in one run', async () => {
        const orders = Array.from({ length: 101 }, (_, i) => order({
            orderId: `old_${i}`,
            paymentId: `pay_old_${i}`,
            paidAt: new Date(PAID.getTime() + i * 60 * 60 * 1000),
        }))
        const db = fakeDb({ payment_orders: orders }) as unknown as SalesDb
        const mails: SaleMail[] = []
        const send = async (mail: SaleMail) => { mails.push(mail); return { ok: true } }
        const now = new Date(PAID.getTime() + 60 * DAY)
        assert.equal(await sendDueSaleMails(db, now, send), 100)
        const numbers = mails.map((mail) => /Order number: (old_\d+)/.exec(mail.lines.join(' '))?.[1])
        assert.equal(numbers[0], 'old_0')
        assert.equal(numbers.at(-1), 'old_99')
        assert.ok(!numbers.includes('old_100'))
        assert.equal(await sendDueSaleMails(db, now, send), 1)
        assert.match(mails.at(-1)?.lines.join(' ') ?? '', /Order number: old_100/)
    })
    it('one "you paid" email per sale, with the refund date, the link and the seller', async () => {
        const db = fakeDb({ subscriptions: [{ subscriptionId: 'sub_1', email: BUYER, plan: 'pro', status: 'active' }] })
        const pay = { paymentId: 'pay_1', paidAt: PAID, currentEnd: new Date('2027-01-01T10:00:00Z') }
        const firsts = await Promise.all([1, 2, 3].map(() => markPaid(db.collection('subscriptions'), { subscriptionId: 'sub_1' }, pay)))
        assert.equal(firsts.filter(Boolean).length, 1)
        const mails: SaleMail[] = []
        await mailPaid('subscriptions', { subscriptionId: 'sub_1' }, db as unknown as SalesDb, async (m) => { mails.push(m); return { ok: true } })
        const text = [mails[0].subject, ...mails[0].lines].join('\n')
        for (const part of ["You're on WhyKnot Pro", '₹1,499', '1 January 2027', '15 December 2026', '/cancel-or-refund/', 'sub_1', 'help@example.com', '1 Test Street'])
            assert.ok(text.includes(part), part)
    })
    it('reminds a running plan once after six months, and not a stopped one', async () => {
        const db = fakeDb({ subscriptions: [
            plan({ paidMailAt: PAID }),
            plan({ subscriptionId: 'sub_2', paidMailAt: PAID, stopAskedAt: PAID }),
            plan({ subscriptionId: 'sub_3', paidMailAt: PAID, status: 'cancelled' }),
        ] }) as unknown as SalesDb
        const sent: SaleMail[] = []
        const send = async (m: SaleMail) => { sent.push(m); return { ok: true } }
        await sendDueSaleMails(db, new Date('2027-05-30T10:00:00Z'), send)
        assert.equal(sent.length, 0)
        for (let i = 0; i < 2; i += 1) await sendDueSaleMails(db, new Date('2027-06-01T10:00:00Z'), send)
        assert.equal(sent.length, 1)
        assert.match(sent[0].lines[0], /₹1,499 a month/)
    })
})

describe('nothing is sold on words the buyer did not tick, or by a seller nobody can find', () => {
    it('wants every box, word for word', () => {
        const { boxes } = saleWords('pro')
        assert.equal(boxes.length, 2)
        assert.equal(agreedTo('pro', boxes), true)
        for (const bad of [undefined, true, [], [boxes[0]], [...boxes].reverse(), [...boxes, 'x'], [boxes[0], boxes[1].replace('1,499', '999')]])
            assert.equal(agreedTo('pro', bad), false)
    })
    it('stays closed while any one detail is missing, whatever the switch says', () => {
        const open = { CHECKOUT_OPEN: 'true' }
        assert.equal(isCheckoutOpen(open, EXAMPLE_SELLER), true)
        for (const [field, name] of Object.entries(SELLER_FIELDS)) {
            for (const blank of [null, '', '  ', '[full address]', 'TBD']) {
                const seller = { ...EXAMPLE_SELLER, [field]: blank }
                assert.deepEqual(missingSellerDetails(seller), [name])
                assert.equal(isCheckoutOpen(open, seller), false)
            }
        }
    })
    it('asks, looks, confirms and cancels while a seller detail is missing', async () => {
        const s = shop({ payment_orders: [order()], subscriptions: [plan()] })
        s.state.sellerMissing = true
        const refund = await s.askFor('refund')
        assert.equal(refund.status, 200)
        assert.equal((await s.post('look', { token: refund.token })).status, 200)
        assert.equal((await s.post('confirm', { token: refund.token, order: 'order_1' })).body.state, 'done')
        const stop = await s.askFor('stop')
        assert.equal(stop.status, 200)
        assert.equal((await s.post('look', { token: stop.token })).status, 200)
        assert.equal((await s.post('confirm', { token: stop.token, order: 'sub_1' })).body.state, 'done')
        assert.deepEqual(s.calls, ['refund pay_1 149900 wk-pay_1-0', 'cancel sub_1 month end'])
    })
    it('refuses a payment plan that does not charge the price on the page', () => {
        const real = { period: 'monthly', interval: 1, item: { amount: 149900, currency: 'INR' } }
        assert.equal(planChargesOurPrice(real, 'pro'), true)
        for (const bad of [null, { ...real, interval: 3 }, { ...real, period: 'yearly' }, { ...real, item: { amount: 149900, currency: 'USD' } }, { ...real, item: { amount: 199900, currency: 'INR' } }])
            assert.equal(planChargesOurPrice(bad, 'pro'), false)
    })
})

describe('money truths added after the outside review', () => {
    it('keeps access and the row while a refund is pending, then finishes it on the daily pass', async () => {
        const s = shop({ payment_orders: [order()] })
        s.state.refundStatus = 'pending'
        const { token } = await s.askFor('refund')
        const pending = await s.post('confirm', { token, order: 'order_1' })
        assert.equal(pending.body.state, 'sent')
        assert.equal(s.db.stores.payment_orders[0].status, 'paid')
        assert.deepEqual(s.revoked, [])
        assert.equal(s.mails.some((mail) => mail.subject.includes('refund is on its way')), false)
        assert.equal(s.db.stores.refund_claims[0].state, 'sent')

        s.remoteRefunds[0].status = 'processed'
        await resumeDueRefunds(s.db as unknown as SalesDb, s.pay, async (letter) => {
            s.mails.push(letter)
            return { ok: true }
        }, async ({ tier }) => { s.revoked.push(tier) }, () => s.state.now)
        assert.equal(s.db.stores.refund_claims[0].state, 'done')
        assert.equal(s.db.stores.payment_orders[0].status, 'refunded')
        assert.deepEqual(s.revoked, ['verified'])
        assert.equal(s.calls.length, 1, 'checking a pending refund never creates another one')
        assert.equal(s.mails.filter((mail) => mail.subject.includes('refund is on its way')).length, 1)

        const failed = shop({ payment_orders: [order()] })
        failed.state.refundStatus = 'pending'
        const link = await failed.askFor('refund')
        await failed.post('confirm', { token: link.token, order: 'order_1' })
        failed.remoteRefunds[0].status = 'failed'
        failed.state.refundStatus = 'failed'
        for (let i = 0; i < 2; i += 1) {
            assert.equal((await failed.post('confirm', { token: link.token, order: 'order_1' })).body.state, 'waiting')
        }
        assert.equal(failed.revoked.length, 0)
        assert.equal(failed.mails.filter((mail) => mail.subject === 'We have your refund request').length, 1)
        assert.equal(failed.mails.filter((mail) => mail.to === EXAMPLE_SELLER.officerEmail).length, 1)
        assert.equal(failed.db.stores.payment_orders[0].status, 'paid')
    })

    it('a failed first attempt uses a new receipt, while a repeat cannot double the refund', async () => {
        const s = shop({ payment_orders: [order()] })
        s.state.refundStatus = 'failed'
        const { token } = await s.askFor('refund')
        assert.equal((await s.post('confirm', { token, order: 'order_1' })).body.state, 'waiting')
        s.state.refundStatus = 'processed'
        assert.equal((await s.post('confirm', { token, order: 'order_1' })).body.state, 'done')
        assert.deepEqual(s.calls, [
            'refund pay_1 149900 wk-pay_1-0',
            'refund pay_1 149900 wk-pay_1-1',
        ])
        await s.post('confirm', { token, order: 'order_1' })
        assert.equal(s.calls.length, 2)
    })

    it('a new seven-day link keeps the first press, but only for sales already paid then', async () => {
        const s = shop({ payment_orders: [order()] })
        const first = await s.askFor('refund')
        s.state.now = new Date(s.state.now.getTime() + 8 * DAY)
        const second = await s.askFor('refund')
        assert.equal(second.body.askedAt, first.body.askedAt)
        const shown = await s.post('look', { token: second.token })
        assert.equal(shown.body.purchases[0].verdict, 'ok', 'the second link did not turn the original request late')
        assert.match(s.mails.at(-1)!.lines.join(' '), /10 December 2026, 12:00 UTC/)

        const later = shop({ payment_orders: [order({ paidAt: undefined })] })
        const before = await later.askFor('refund')
        Object.assign(later.db.stores.payment_orders[0], { paidAt: new Date(later.state.now.getTime() + DAY) })
        later.state.now = new Date(later.state.now.getTime() + 8 * DAY)
        const after = await later.askFor('refund')
        assert.equal(after.body.askedAt, before.body.askedAt)
        const bought = (await later.post('look', { token: after.token })).body.purchases
        assert.deepEqual(bought.map((p) => p.verdict), ['ok'], 'a purchase made after the first press counts from the second one')
    })

    it('an old event supplies the real amount and time without rewriting the old row', async () => {
        const s = shop({
            payment_orders: [order({ paidAt: undefined, amount: 123400, paymentId: undefined })],
            payment_events: [{
                type: 'payment.captured', orderId: 'order_1',
                raw: { payload: { payment: { entity: {
                    id: 'pay_old', amount: 123400, currency: 'INR', status: 'captured', created_at: PAID.getTime() / 1000,
                } } } },
            }],
        })
        const before = JSON.stringify(s.db.stores.payment_orders)
        const { token } = await s.askFor('refund')
        const shown = await s.post('look', { token })
        assert.equal(shown.body.purchases[0].paidAt, PAID.toISOString())
        assert.equal(shown.body.purchases[0].price, '₹1,234')
        assert.equal(shown.body.purchases[0].verdict, 'ok')
        assert.equal(JSON.stringify(s.db.stores.payment_orders), before)
    })

    it('a late "failed" message cannot undo a refund that arrived', async () => {
        const s = shop({ payment_orders: [order()] })
        const { token } = await s.askFor('refund')
        assert.equal((await s.post('confirm', { token, order: 'order_1' })).body.state, 'done')
        await failRefund({ db: s.db as unknown as SalesDb, paymentId: 'pay_1', refundId: 'rfnd_old', why: 'late', send: async () => ({ ok: true }) })
        assert.equal(s.db.stores.refund_claims[0].state, 'done')
    })

    it('a month sent back by hand ends the access, but the running plan can still be stopped', async () => {
        const s = shop({ subscriptions: [plan()] })
        const known = await finishRefund({
            db: s.db as unknown as SalesDb, paymentId: 'pay_s1', refundId: 'rfnd_hand', amount: 149900,
            revoke: async ({ tier }) => { s.revoked.push(tier) }, now: () => s.state.now,
        })
        assert.equal(known, true)
        assert.deepEqual([s.revoked, s.db.stores.subscriptions[0].status, s.mails.length], [['pro'], 'active', 0])
        assert.ok(s.db.stores.subscriptions[0].refundedAt)
        const { token } = await s.askFor('stop')
        assert.equal((await s.post('confirm', { token, order: 'sub_1' })).body.state, 'done')
    })

    it('a stop that broke off after the cancellation still gives the late charge back, once', async () => {
        const s = shop({ subscriptions: [plan()] })
        const { token } = await s.askFor('stop')
        Object.assign(s.db.stores.subscriptions[0], { lastPaymentId: 'pay_late', lastPaidAt: new Date(s.state.now.getTime() + DAY) })
        s.state.now = new Date(s.state.now.getTime() + 2 * DAY)
        const real = s.pay.fetchPayment
        s.pay.fetchPayment = async () => { throw new Error('the process stopped here') }
        assert.equal((await s.post('confirm', { token, order: 'sub_1' })).body.state, 'waiting')
        s.pay.fetchPayment = real
        for (let i = 0; i < 2; i += 1) assert.equal((await s.post('confirm', { token, order: 'sub_1' })).body.state, 'done')
        assert.deepEqual(s.calls, ['cancel sub_1 now', 'refund pay_late 149900 wk-pay_late-0'])
        assert.equal(s.db.stores.subscriptions[0].refundedAt, undefined, 'the first month was not refunded')
    })

    it('a refund that broke off after the tier was taken back is finished, with one letter', async () => {
        const s = shop({ payment_orders: [order()] })
        const { token } = await s.askFor('refund')
        await s.post('confirm', { token, order: 'order_1' })
        const claim = s.db.stores.refund_claims[0]
        Object.assign(claim, { state: 'working', receiptAt: undefined }); delete claim.receiptAt
        const letters = () => s.mails.filter((mail) => mail.subject.includes('refund is on its way')).length
        const before = letters()
        for (let i = 0; i < 2; i += 1) assert.equal((await s.post('confirm', { token, order: 'order_1' })).body.state, 'done')
        assert.deepEqual([claim.state, letters() - before, s.calls.length], ['done', 1, 1])
    })

    it('an old entitlement without a date goes to a person instead of inventing one or moving money', async () => {
        const s = shop({
            payment_orders: [order({ paidAt: undefined, paymentId: undefined })],
            entitlements: [{ email: BUYER, tier: 'verified', status: 'active', razorpayOrderId: 'order_1', razorpayPaymentId: 'pay_old' }],
        })
        const { token } = await s.askFor('refund')
        const shown = await s.post('look', { token })
        assert.equal(shown.body.purchases[0].verdict, 'person')
        assert.equal(shown.body.purchases[0].paidAt, undefined)
        const answer = await s.post('confirm', { token, order: 'order_1' })
        assert.equal(answer.body.state, 'waiting')
        assert.equal(s.db.stores.refund_claims[0].state, 'person')
        assert.deepEqual(s.calls, [])
    })
})
