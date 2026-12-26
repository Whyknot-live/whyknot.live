import { readFileSync as _rfsHC, readdirSync as _rdsHC } from 'node:fs'
import { dirname as _dnHC, join as _jnHC } from 'node:path'
import { fileURLToPath as _futpHC } from 'node:url'
import { CHECKOUT_OPEN_ENV as _coeHC, PLAN_CTA as _pcHC, checkoutNote as _cnHC, isCheckoutOpen as _icoHC, planCta as _pCFnHC, type PaidPlan } from './checkout'
import { sponsorSlotAvailabilityLabel as _ssalHC } from './sponsor-availability'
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
    it('gates the new pages, terms and links on the same rule', () => {
        assert.match(file('../pages/[selling].astro'), /if \(!isSellerComplete\(\)\) return \[\]/)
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

// Joined from honest-claims.test.ts
;(() => {
const readFileSync = _rfsHC; const readdirSync = _rdsHC; const dirname = _dnHC; const join = _jnHC; const fileURLToPath = _futpHC; const CHECKOUT_OPEN_ENV = _coeHC; const PLAN_CTA = _pcHC; const checkoutNote = _cnHC; const isCheckoutOpen = _icoHC; const planCta = _pCFnHC; const sponsorSlotAvailabilityLabel = _ssalHC;

// Claims the live site dropped on 23 Dec 2026 because nothing behind them was
// true. They must not come back with a merge.
const src = join(dirname(fileURLToPath(import.meta.url)), '..')
const BANNED = [
    /verified by (actual )?humans/i,
    /join thousands/i,
    /hand-?picked/i,
    /hand-curated/i,
    /every sunday|see you sunday|sunday roundup is still/i,
    /within 48 hours|48h SLA/i,
    /receipt sent by email|gst invoice|gst receipt/i,
    /scored on real performance/i,
    /one dispatch per week|weekly curated drops/i,
    /one-click unsubscribe in every email/i,
    /rechecked continuously|we keep checking automatically/i,
    /all legitimate requests are honou?red promptly/i,
    /label coverage 100%/i,
    /curated sites are in review/i,
    /audited, scored|entry is audited/i,
    /buys an ad slot/i,
    /Maya Chen|Rowan Bell|Samir Shah|northstar-studio|arcade-atlas/,
]

// A report gets a ticket at once and warns the grievance officer before 48 hours are up
// (backend/src/jobs/send-sale-mails.ts). Both pages stay hidden until that officer is named.
const ANSWERED = new Set(['pages/terms-of-service.astro', 'lib/widgets/cancel-page.ts'])

const files = (dir: string): string[] =>
    readdirSync(join(src, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
    )
const shipped = files('.').filter(
    (f) => /\.(astro|ts|json|md)$/.test(f) && !/\.test\.ts$/.test(f),
)

describe('claims the site may not make', () => {
    it('finds none in anything that ships', () => {
        const found = shipped.flatMap((f) => {
            const text = readFileSync(join(src, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '')
            return BANNED.filter((claim) => claim.test(text) && !(ANSWERED.has(f) && claim.source.startsWith('within 48'))).map((claim) => `${f}: ${claim}`)
        })
        assert.deepStrictEqual(found, [])
    })

    it('has something to read and a pattern that bites', () => {
        assert.ok(shipped.length > 100)
        assert.ok(BANNED.some((claim) => claim.test('Scored on real performance, verified by actual humans.')))
    })

    it('offers nothing for sale while checkout is closed', () => {
        // The one lever both money pages read (`isCheckoutOpen`, lib/checkout.ts):
        // closed unless the deploy says exactly true. While closed, no paid tier
        // offers its buy button, whatever the deploy variable says instead.
        const plans: PaidPlan[] = ['verified', 'pro', 'team']
        const closedEnvs: (Record<string, unknown> | undefined)[] = [
            undefined,
            {},
            { [CHECKOUT_OPEN_ENV]: '' },
            { [CHECKOUT_OPEN_ENV]: 'false' },
            { [CHECKOUT_OPEN_ENV]: '0' },
            { [CHECKOUT_OPEN_ENV]: 'yes' },
        ]
        for (const env of closedEnvs) {
            assert.strictEqual(isCheckoutOpen(env), false, String(JSON.stringify(env) ?? 'unset'))
            for (const plan of plans) {
                const cta = planCta(plan, isCheckoutOpen(env))
                assert.notStrictEqual(cta.kind, 'checkout', `${plan} on ${String(JSON.stringify(env) ?? 'unset')}`)
                assert.notStrictEqual(cta.label, PLAN_CTA[plan], `${plan} on ${String(JSON.stringify(env) ?? 'unset')}`)
                assert.ok(cta.kind === 'updates' && cta.href === '/newsletter/#subscribe')
            }
        }
        // The closed page explains instead of selling.
        assert.match(checkoutNote(false) ?? '', /not available to purchase yet/)
        assert.strictEqual(checkoutNote(true), null)
        // The sponsor page's closed line claims nothing is open either.
        assert.match(sponsorSlotAvailabilityLabel({ checkoutOpen: false, summary: null }), /Booking opens at launch/)
        // The bite: when the deploy does open checkout, exactly these buy buttons render.
        for (const plan of plans)
            assert.deepStrictEqual(planCta(plan, true), { kind: 'checkout', plan, label: PLAN_CTA[plan], href: undefined })
    })
})
})()
