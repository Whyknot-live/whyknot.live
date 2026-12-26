import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SELLER, isSellerComplete, missingSellerDetails, type Seller } from './seller'
import { PRICES } from './prices'
import { saleWords, type Product } from './sale-words'
import { isCheckoutOpen } from './checkout'

const file = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const filled = Object.fromEntries(Object.keys(SELLER).map((field) => [field, 'Test value'])) as Seller

describe('page and server sell the same thing', () => {
    // The two are deployed apart and cannot import each other, so each holds a copy.
    for (const name of ['prices.ts', 'seller.ts', 'sale-words.ts', 'vote-rules.ts']) {
        it(`${name} is the same file in both`, () => {
            assert.equal(file(`./${name}`), file(`../../../backend/src/utils/${name}`))
        })
    }
    it('seller.json is the same file in both', () => {
        assert.equal(file('../data/seller.json'), file('../../../backend/src/data/seller.json'))
    })
})

describe('the words before paying', () => {
    it('give the price from prices.ts on the line, on the button and in the monthly box', () => {
        for (const product of Object.keys(PRICES.INR) as Product[]) {
            const words = saleWords(product)
            const price = `₹${(PRICES.INR[product] / 100).toLocaleString('en-IN')}`
            assert.ok(words.lead.includes(price) && words.button.includes(price), product)
            assert.match(words.detail, /Total price.*Sold by Resquest.*Full refund within 14 days/)
            const monthly = product === 'pro' || product === 'team'
            assert.equal(words.boxes.length, monthly ? 2 : 1)
            if (monthly) assert.ok(words.boxes[1].includes(price))
        }
    })
    it('are typed nowhere else', () => {
        for (const page of ['../pages/pricing/index.astro', '../components/CheckoutButton.astro', '../components/SaleTerms.astro', '../components/RefundPolicy.astro', '../components/CancelOrRefund.astro', '../pages/terms-of-service.astro'])
            assert.doesNotMatch(file(page), /(₹|Rs\.? ?)\d/, page)
    })
    it('come with boxes that start empty', () => {
        assert.doesNotMatch(file('../components/SaleTerms.astro'), /\schecked/)
    })
})

describe('a missing seller detail keeps the old pages up', () => {
    it('is the state today, and the sales check names every blank', () => {
        const run = spawnSync('bun', ['scripts/sales-check.mjs'], { cwd: fileURLToPath(new URL('../..', import.meta.url)), encoding: 'utf8' })
        const missing = missingSellerDetails()
        assert.equal(run.status, missing.length ? 1 : 0, run.stderr)
        for (const name of missing) assert.ok(run.stderr.includes(name), name)
    })
    it('keeps checkout shut even when the deploy opens it', () => {
        const open = { PUBLIC_CHECKOUT_OPEN: 'true' }
        assert.equal(isCheckoutOpen(open, filled), true)
        for (const field of Object.keys(filled)) assert.equal(isCheckoutOpen(open, { ...filled, [field]: null }), false, field)
    })
    it('always builds the cancel page; only the policy, terms and links wait for the details', () => {
        const paths = /return \[([\s\S]*?)\n    \];/.exec(file('../pages/[selling].astro'))?.[1] ?? ''
        assert.match(paths, /^\s*\{ params: \{ selling: 'cancel-or-refund' \} \},/)
        assert.match(paths, /isSellerComplete\(\) \? \[\{ params: \{ selling: 'refund-policy'/)
        for (const page of ['../pages/terms-of-service.astro', '../layouts/Layout.astro'])
            assert.match(file(page), /const selling = isSellerComplete\(\)/)
        assert.equal(isSellerComplete({ ...filled, address: '[full address]' }), false)
    })
    it('prints no square-bracket blank on any page', () => {
        for (const page of ['../pages/terms-of-service.astro', '../components/RefundPolicy.astro', '../components/CancelOrRefund.astro', '../components/SaleTerms.astro'])
            assert.doesNotMatch(file(page).split('---').slice(2).join('---').split('<script')[0], /^[^{]*\[[A-Za-z][^\]{]*\]\s*(<|$)/m, page)
        assert.ok(existsSync(new URL('../components/RefundPolicy.astro', import.meta.url)))
    })
})
