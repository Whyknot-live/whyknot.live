import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import payments from '../routes/payments'
import sponsor from '../routes/sponsor'
import { isCheckoutOpen } from '../utils/checkout'
import { EXAMPLE_SELLER } from './seller-example'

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
