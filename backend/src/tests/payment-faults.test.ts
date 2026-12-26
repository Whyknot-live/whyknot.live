import { beforeEach as _beCC } from 'node:test'
import { resetLocalRateLimiter as _rrlCC } from '../utils/rate-limit'
import { test as _testCC } from 'node:test'
import checkoutPayments from '../routes/payments'
import { isCheckoutOpen as _icoCC } from '../utils/checkout'
import { EXAMPLE_SELLER as _esCC } from './seller-example'
import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import * as payments from '../routes/payments'
import sponsor from '../routes/sponsor'
import { validateEnv } from '../utils/env'

const BASE_ENV = {
    MONGODB_URI: 'mongodb://127.0.0.1:27017',
    MONGODB_DB: 'whyknot_test',
    ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    ADMIN_JWT_SECRET: 'test-secret-test-secret-test-secret',
}

describe('a currency without its own price is refused', () => {
    it('does not start with USD, which would charge the rupee number as dollars', () => {
        assert.throws(() => validateEnv({ ...BASE_ENV, RAZORPAY_CURRENCY: 'USD' }))
    })

    it('starts with rupees, however written, or with nothing set', () => {
        for (const currency of [undefined, '', 'INR', ' inr '])
            assert.doesNotThrow(() => validateEnv({ ...BASE_ENV, RAZORPAY_CURRENCY: currency }), String(currency))
    })
})

describe('a subscription has an end', () => {
    it('asks Razorpay for twelve monthly charges', () => {
        const build = (payments as Record<string, unknown>).subscriptionRequest as
            | ((planId: string, plan: 'pro' | 'team', email: string) => Record<string, unknown>)
            | undefined
        assert.equal(typeof build, 'function')
        for (const plan of ['pro', 'team'] as const)
            assert.deepEqual(build!('plan_x', plan, 'a@example.com'), {
                plan_id: 'plan_x',
                total_count: 12,
                customer_notify: 1,
                notes: { email: 'a@example.com', plan },
            })
    })
})

describe('checkout is closed unless the service opens it', () => {
    const before = process.env.CHECKOUT_OPEN
    afterEach(() => {
        if (before === undefined) delete process.env.CHECKOUT_OPEN
        else process.env.CHECKOUT_OPEN = before
    })
    const post = (router: typeof sponsor, path: string) =>
        router.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    const create = [
        [payments.default, '/payments/create-order'],
        [payments.default, '/payments/create-subscription'],
        [sponsor, '/sponsor/order'],
    ] as const

    for (const value of [undefined, '', 'false', '1', 'yes']) {
        it(`creates nothing when CHECKOUT_OPEN is ${JSON.stringify(value)}`, async () => {
            if (value === undefined) delete process.env.CHECKOUT_OPEN
            else process.env.CHECKOUT_OPEN = value
            for (const [router, path] of create) {
                const res = await post(router, path)
                assert.equal(res.status, 503, path)
                assert.deepEqual(await res.json(), { error: 'checkout_closed' }, path)
            }
        })
    }

    it('leaves verify and webhooks for earlier orders alone', async () => {
        delete process.env.CHECKOUT_OPEN
        for (const path of ['/payments/verify', '/payments/webhook']) {
            const res = await post(payments.default, path)
            assert.doesNotMatch(await res.text(), /checkout_closed/, path)
        }
    })
})

/** Just enough of a collection: equality and $gte filters, $set and $unset. */
function fakeCollection(rows: Array<Record<string, unknown>>) {
    const matches = (row: Record<string, unknown>, filter: Record<string, unknown>) =>
        Object.entries(filter).every(([k, v]) =>
            v && typeof v === 'object' && '$gte' in v ? (row[k] as Date) >= (v as { $gte: Date }).$gte : row[k] === v,
        )
    return {
        rows,
        find: (filter: Record<string, unknown>) => ({
            sort: () => ({ limit: () => ({ toArray: async () => rows.filter((r) => matches(r, filter)) }) }),
        }),
        updateOne: async (filter: Record<string, unknown>, update: { $set?: object; $unset?: object }) => {
            const row = rows.find((r) => matches(r, filter))
            if (!row) return
            Object.assign(row, update.$set)
            for (const key of Object.keys(update.$unset ?? {})) delete row[key]
        },
    }
}

describe('a finished or cancelled checkout is never handed out again', () => {
    const since = new Date('2026-12-24T00:00:00Z')
    const row = (status: string) => ({
        subscriptionId: `sub_${status}`, email: 'a@example.com', plan: 'pro', status,
        createdAt: new Date('2026-12-24T00:05:00Z'), dedupeKey: 'k',
    })
    const api = payments as unknown as {
        findRecentCheckout?: (c: unknown, email: string, plan: string, since: Date) => Promise<unknown>
        settleCheckout?: (c: unknown, id: Record<string, string>, status: string) => Promise<unknown>
    }

    it('reuses only a checkout still waiting to be paid', async () => {
        assert.equal(typeof api.findRecentCheckout, 'function')
        for (const status of ['active', 'cancelled', 'completed', 'halted'])
            assert.equal(await api.findRecentCheckout!(fakeCollection([row(status)]), 'a@example.com', 'pro', since), null, status)
        assert.ok(await api.findRecentCheckout!(fakeCollection([row('created')]), 'a@example.com', 'pro', since))
    })

    it('frees the duplicate key when a checkout settles, so a new one can be made', async () => {
        assert.equal(typeof api.settleCheckout, 'function')
        const rows = fakeCollection([row('created')])
        await api.settleCheckout!(rows, { subscriptionId: 'sub_created' }, 'cancelled')
        assert.equal(rows.rows[0].status, 'cancelled')
        assert.equal('dedupeKey' in rows.rows[0], false)
    })

    it('records what Razorpay says happened to a subscription or an order', async () => {
        const settled: Array<Record<string, unknown>> = []
        const run = (body: unknown) => {
            const rawBody = JSON.stringify(body)
            return payments.processWebhook({
                rawBody,
                signature: crypto.createHmac('sha256', 's').update(rawBody).digest('hex'),
                eventId: `evt_${settled.length}`,
                secret: 's',
                allowUnsigned: false,
                effects: {
                    connectDb: async () => undefined,
                    recordPaymentEvent: async () => true,
                    findSubscription: async () => null,
                    findPaymentOrder: async () => null,
                    grantEntitlement: async () => undefined,
                    markSlotOrderPaid: async () => undefined,
                    deletePaymentEvent: async () => undefined,
                    logWarn: () => undefined,
                    settleCheckout: async (input: Record<string, unknown>) => { settled.push(input) },
                } as payments.WebhookEffects,
            })
        }
        await run({ event: 'subscription.cancelled', payload: { subscription: { entity: { id: 'sub_1', status: 'cancelled' } } } })
        await run({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', status: 'captured' } } } })
        assert.deepEqual(settled, [
            { subscriptionId: 'sub_1', status: 'cancelled' },
            { orderId: 'order_1', status: 'paid' },
        ])
    })
})

// Joined from checkout-closed.test.ts
describe('checkout closed (joined)', () => {
  _beCC(() => _rrlCC())
const test = _testCC; const payments = checkoutPayments; const isCheckoutOpen = _icoCC; const EXAMPLE_SELLER = _esCC;

const post = (router: typeof payments, path: string) =>
    router.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })

const CREATE = [
    [payments, '/payments/create-order'],
    [payments, '/payments/create-subscription'],
    [sponsor, '/sponsor/order'],
] as const

const before = process.env.CHECKOUT_OPEN
afterEach(() => {
    if (before === undefined) delete process.env.CHECKOUT_OPEN
    else process.env.CHECKOUT_OPEN = before
})

describe('checkout is closed unless the service opens it', () => {
    for (const value of [undefined, '', 'false', '1', 'yes']) {
        test(`no order or subscription is created when CHECKOUT_OPEN is ${JSON.stringify(value)}`, async () => {
            if (value === undefined) delete process.env.CHECKOUT_OPEN
            else process.env.CHECKOUT_OPEN = value
            for (const [router, path] of CREATE) {
                const res = await post(router, path)
                assert.equal(res.status, 503, path)
                assert.deepEqual(await res.json(), { error: 'checkout_closed' }, path)
            }
        })
    }

    test('only an explicit true opens it', () => {
        assert.equal(isCheckoutOpen({ CHECKOUT_OPEN: ' TRUE ' }, EXAMPLE_SELLER), true)
        assert.equal(isCheckoutOpen({}, EXAMPLE_SELLER), false)
    })

    test('verify and webhook for past payments do not read the switch', async () => {
        delete process.env.CHECKOUT_OPEN
        for (const path of ['/payments/verify', '/payments/webhook']) {
            const res = await post(payments, path)
            assert.doesNotMatch(await res.text(), /checkout_closed/, path)
        }
    })
})
})
