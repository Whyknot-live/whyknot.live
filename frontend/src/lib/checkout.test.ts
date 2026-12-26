/**
 * The checkout switch, and the paid CTA it produces.
 *
 * Jay's pick, 5 Dec 2026: *"Yes, at deploy: on deploy day the plans point at checkout and link the
 * sponsor page; build it now behind the deploy, tests first."* So one switch decides whether money
 * is for sale, it reads false unless the deploy sets it, and BOTH pages that render a paid CTA read
 * it from here. `pages/sponsor/index.astro:95` currently states the same fact as a hardcoded
 * attribute (`data-checkout-available="false"`), which is the copy that would drift on deploy day.
 *
 * The money bar is guarded here too: opening checkout may never change what the pricing page says
 * about money buying rank, score or badge (`pages/pricing/index.astro:67,135`).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readSource, stripAstroComments } from './guard-helpers'
import { SELLER, type Seller, missingSellerDetails, sellerForPrint } from './seller'
import {
    CHECKOUT_OPEN_ENV,
    PLAN_CTA,
    SPONSOR_LINK,
    checkoutNote,
    isCheckoutOpen,
    planCta,
} from './checkout'

const FILLED = Object.fromEntries(Object.keys(SELLER).map((field) => [field, 'Test value'])) as Seller

const page = (rel: string) => readSource(import.meta.url, rel)

describe('isCheckoutOpen', () => {
    it('is closed when the env says nothing, or anything that is not true', () => {
        const closed = [
            undefined,
            {},
            { [CHECKOUT_OPEN_ENV]: '' },
            { [CHECKOUT_OPEN_ENV]: 'false' },
            { [CHECKOUT_OPEN_ENV]: '0' },
            { [CHECKOUT_OPEN_ENV]: 'yes' },
            { [CHECKOUT_OPEN_ENV]: 'TRUE!' },
        ]
        for (const env of closed) {
            assert.strictEqual(isCheckoutOpen(env as Record<string, unknown> | undefined, FILLED), false)
        }
    })

    it('opens on an explicit true, whatever the case or padding', () => {
        for (const value of ['true', 'TRUE', ' true ', 'True']) {
            assert.strictEqual(isCheckoutOpen({ [CHECKOUT_OPEN_ENV]: value }, FILLED), true)
        }
    })

    it('is anchored to one public env name, so a deploy flips it in one place', () => {
        assert.strictEqual(CHECKOUT_OPEN_ENV, 'PUBLIC_CHECKOUT_OPEN')
    })
})

describe('planCta', () => {
    it('offers the launch-update link while checkout is closed', () => {
        for (const plan of ['verified', 'pro', 'team'] as const) {
            const cta = planCta(plan, false)
            assert.strictEqual(cta.kind, 'updates')
            assert.strictEqual(cta.href, '/newsletter/#subscribe')
            assert.strictEqual(cta.label, 'Follow launch updates')
            assert.strictEqual(cta.plan, undefined)
        }
    })

    it('offers the checkout button, with the tier own label, once open', () => {
        const cta = planCta('verified', true)
        assert.strictEqual(cta.kind, 'checkout')
        assert.strictEqual(cta.plan, 'verified')
        assert.strictEqual(cta.label, PLAN_CTA.verified)
        assert.strictEqual(cta.href, undefined)
    })

    it('never falls back to a generic label for a paid plan', () => {
        assert.deepStrictEqual(
            { verified: PLAN_CTA.verified, pro: PLAN_CTA.pro, team: PLAN_CTA.team },
            { verified: 'Claim your site', pro: 'Start Pro', team: 'Start Team' },
        )
        for (const plan of ['verified', 'pro', 'team'] as const) {
            assert.notStrictEqual(planCta(plan, true).label, 'Pay now')
        }
    })
})

describe('checkoutNote', () => {
    it('tells the truth while checkout is closed', () => {
        const note = checkoutNote(false)
        assert.ok(note)
        assert.match(note as string, /Checkout opens at launch/)
        assert.match(note as string, /not available to purchase yet/)
    })

    it('says nothing at all once checkout is open', () => {
        assert.strictEqual(checkoutNote(true), null)
    })
})

describe('SPONSOR_LINK', () => {
    it('points at the sponsor page, which is where a slot is bought', () => {
        assert.strictEqual(SPONSOR_LINK.href, '/sponsor/')
        assert.match(SPONSOR_LINK.label, /[Ss]ponsor/)
    })
})

const hasPricingCheckoutContract = (src: string): boolean => {
    const clean = stripAstroComments(src)
    return (
        /from '\.\.\/\.\.\/lib\/checkout'/.test(clean) &&
        /isCheckoutOpen/.test(clean) &&
        /planCta/.test(clean) &&
        /CheckoutButton/.test(clean) &&
        /SPONSOR_LINK/.test(clean) &&
        /Money never buys a score, a rank, or a badge/.test(clean) &&
        /Does paying improve my score\?/.test(clean) &&
        /Paid placement is always labeled Sponsored/.test(clean)
    )
}

const hasSponsorCheckoutContract = (src: string): boolean => {
    const clean = stripAstroComments(src)
    return (
        /from '\.\.\/\.\.\/lib\/checkout'/.test(clean) &&
        !/data-checkout-available="(true|false)"/.test(clean)
    )
}

describe('the pricing page', () => {
    const src = page('../pages/pricing/index.astro')

    it('wires checkout module, sponsor link, and money-bar copy', () => {
        assert.strictEqual(hasPricingCheckoutContract(src), true)
    })

    it('negative control: dropping money-bar copy or checkout import fails the pricing guard', () => {
        assert.strictEqual(
            hasPricingCheckoutContract(src.replaceAll('Money never buys a score, a rank, or a badge', 'Pay to rank higher')),
            false,
        )
    })
})

describe('the sponsor page', () => {
    const src = page('../pages/sponsor/index.astro')

    it('reads the same switch instead of hardcoding it', () => {
        assert.strictEqual(hasSponsorCheckoutContract(src), true)
    })

    it('negative control: hardcoding data-checkout-available="false" fails the sponsor guard', () => {
        assert.strictEqual(
            hasSponsorCheckoutContract(`${src}\n<form data-checkout-available="false"></form>`),
            false,
        )
    })
})

describe('printed seller details', () => {
    it('never open checkout: what fills a gap in a letter is not a detail the owner gave', () => {
        const blank = Object.fromEntries(Object.keys(SELLER).map((field) => [field, null])) as Seller
        const printed = sellerForPrint(blank)
        assert.strictEqual(printed.supportEmail, 'hello@whyknot.live')
        assert.strictEqual(printed.address, null, 'an email address is no postal address')
        assert.strictEqual(isCheckoutOpen({ [CHECKOUT_OPEN_ENV]: 'true' }, blank), false)
        assert.strictEqual(isCheckoutOpen({ [CHECKOUT_OPEN_ENV]: 'true' }), missingSellerDetails(SELLER).length === 0)
        assert.doesNotMatch(readSource(import.meta.url, './checkout.ts'), /sellerForPrint/)
    })
})
