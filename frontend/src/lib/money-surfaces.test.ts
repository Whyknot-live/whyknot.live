/**
 * Money surfaces (REVERSE-ENGINEER §10 step 6, 11 Dec 2026): sponsor slot
 * availability honesty, pricing→sponsor door, price truth, C3 neutrality.
 *
 * The checkout switch itself is Row 07's (lib/checkout.ts, render.yaml
 * pinned false) and is not rebuilt here. What step 6 adds around it is
 * guarded here: an availability line per bookable sponsor card derived
 * ONLY from the existing GET /api/sponsor/availability payload (closed ⇒
 * no fetch, no number; unknown ⇒ no open claim), a booking note that stops
 * claiming taken dates while closed, a date-select error fallback that
 * downgrades instead of offering a free date, prices that equal backend
 * paise, and the neutral SponsoredTag tokens. Amounts with no config
 * source (pinned week, Pro/Team) are deliberately NOT asserted — they are
 * a Jay price pick in lane/ASK.md, never invented here.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import {
    sponsorSlotAvailabilityLabel,
    summariseSponsorAvailability,
    type SponsorSlotId,
} from './sponsor-availability'

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

const sponsorPage = read('../pages/sponsor/index.astro')
const pricingPage = read('../pages/pricing/index.astro')
const primitives = read('../styles/components/primitives.css')
const tokens = read('../styles/tokens.css')
const boostSlot = read('../components/BoostSlot.astro')
const backendSponsor = read('../../../backend/src/routes/sponsor.ts')
const backendRazorpay = read('../../../backend/src/utils/razorpay.ts')
const renderYaml = read('../../../render.yaml')

/** A 30-day availability payload in the GET /sponsor/availability shape. */
function fixture(openDays: number, slot: SponsorSlotId = 'launch-boost') {
    return {
        currency: 'INR',
        capacityPerDay: 1,
        windowDays: 30,
        amountsPaise: { 'launch-boost': 250000, newsletter: 1500000 },
        days: Array.from({ length: 30 }, (_, i) => ({
            date: `2026-12-${String(i + 1).padStart(2, '0')}`,
            slots: {
                'launch-boost': { available: slot === 'launch-boost' ? i < openDays : true, capacity: 1 },
                newsletter: { available: slot === 'newsletter' ? i < openDays : true, capacity: 1 },
            },
        })),
    }
}

describe('sponsor availability helper: no claim without a source', () => {
    it('summarises a real payload: open days counted per slot', () => {
        assert.deepStrictEqual(summariseSponsorAvailability(fixture(27), 'launch-boost'), {
            openDays: 27,
            windowDays: 30,
        })
        assert.deepStrictEqual(summariseSponsorAvailability(fixture(3, 'newsletter'), 'newsletter'), {
            openDays: 3,
            windowDays: 30,
        })
    })

    it('closed checkout shows no number and never the word open', () => {
        const label = sponsorSlotAvailabilityLabel({ checkoutOpen: false, summary: fixtureSummary(27) })
        assert.match(label, /Booking opens at launch/)
        assert.doesNotMatch(label, /\b\d+\b/, 'closed copy carries no count')
        assert.doesNotMatch(label, /\bopen\b/i, 'closed copy claims nothing open')
    })

    it('open checkout with a known payload states the derived count', () => {
        assert.strictEqual(
            sponsorSlotAvailabilityLabel({ checkoutOpen: true, summary: fixtureSummary(27) }),
            '27 of 30 days open',
        )
    })

    it('open checkout with zero open days downgrades to an honest none', () => {
        assert.strictEqual(
            sponsorSlotAvailabilityLabel({ checkoutOpen: true, summary: fixtureSummary(0) }),
            'No days open in the next 30 days.',
        )
    })

    it('unknown payloads downgrade: null, empty and malformed all say not shown', () => {
        for (const payload of [null, undefined, {}, { days: [] }, { days: 'nope' }, 'x', 42]) {
            assert.strictEqual(summariseSponsorAvailability(payload, 'launch-boost'), null)
        }
        const malformed = fixture(27)
        ;(malformed.days[3].slots['launch-boost'] as { available: unknown }).available = 'yes'
        assert.strictEqual(summariseSponsorAvailability(malformed, 'launch-boost'), null, 'a non-boolean day makes the whole read unknown')
        assert.strictEqual(
            sponsorSlotAvailabilityLabel({ checkoutOpen: true, summary: null }),
            'Availability is not shown yet.',
        )
    })

    it('negative control: mutating the fixture flips the copy both ways', () => {
        const payload = fixture(27)
        const before = sponsorSlotAvailabilityLabel({
            checkoutOpen: true,
            summary: summariseSponsorAvailability(payload, 'launch-boost'),
        })
        // Take every remaining day: the open claim must collapse.
        for (const day of payload.days) day.slots['launch-boost'].available = false
        const taken = sponsorSlotAvailabilityLabel({
            checkoutOpen: true,
            summary: summariseSponsorAvailability(payload, 'launch-boost'),
        })
        assert.strictEqual(before, '27 of 30 days open')
        assert.strictEqual(taken, 'No days open in the next 30 days.')
        // Free exactly one day: the count follows the source, not a copy constant.
        payload.days[9].slots['launch-boost'].available = true
        assert.strictEqual(
            sponsorSlotAvailabilityLabel({
                checkoutOpen: true,
                summary: summariseSponsorAvailability(payload, 'launch-boost'),
            }),
            '1 of 30 days open',
        )
    })

    function fixtureSummary(openDays: number) {
        return summariseSponsorAvailability(fixture(openDays), 'launch-boost')
    }
})

describe('the sponsor page: cards carry the derived state, closed stays closed', () => {
    it('imports the helper in frontmatter and in the booking script (one logic source)', () => {
        const imports = sponsorPage.match(/from '\.\.\/\.\.\/lib\/sponsor-availability'/g) ?? []
        assert.ok(imports.length >= 2, `helper imported twice (frontmatter + script), found ${imports.length}`)
        assert.match(sponsorPage, /sponsorSlotAvailabilityLabel/)
        assert.match(sponsorPage, /summariseSponsorAvailability/)
    })

    it('renders one availability line per card, keyed by slot', () => {
        assert.match(sponsorPage, /data-sponsor-availability-for=\{tier\.slot\}/)
    })

    it('server-renders the helper label, and an enquiry-only line for pinned week', () => {
        assert.match(sponsorPage, /sponsorSlotAvailabilityLabel\(\{\s*checkoutOpen,\s*summary:\s*null\s*\}\)/)
        assert.match(sponsorPage, /By enquiry only/, 'pinned week (no backend slot) claims no calendar days')
        assert.match(sponsorPage, /not in the booking calendar/)
    })

    it('paints card lines from the same availability fetch, behind the checkout gate', () => {
        const gate = sponsorPage.indexOf('if (!checkoutAvailable) return;')
        const fetchAt = sponsorPage.indexOf("/api/sponsor/availability")
        assert.ok(gate > -1, 'the checkoutAvailable gate exists')
        assert.ok(fetchAt > gate, 'availability is fetched only after the gate')
        const scriptAt = sponsorPage.indexOf('<script>')
        assert.ok(scriptAt > -1, 'a client script exists')
        assert.ok(
            sponsorPage.slice(scriptAt).includes('data-sponsor-availability-for'),
            'the script paints the card lines',
        )
    })

    it('booking note is conditional: closed says dates are not shown, open keeps the taken-dates line', () => {
        assert.match(sponsorPage, /checkoutOpen \? 'Next 30 days, 1 slot\/day per type\. Taken dates are marked paid\.'/)
        assert.match(sponsorPage, /'Booking opens at launch\. Dates are not shown yet\.'/)
    })

    it('fetch failure downgrades: disabled unknown date option, no pick-any-date offer', () => {
        assert.doesNotMatch(sponsorPage, /Pick any date/, 'unknown availability never offers a free date')
        assert.match(sponsorPage, /setDateOptions\(\[\{ value: '', label: 'Availability unavailable', disabled: true \}\]\)/)
    })

    it('closed form stays disabled behind the one switch', () => {
        assert.match(sponsorPage, /data-checkout-available=\{String\(checkoutOpen\)\}/)
        assert.match(sponsorPage, /<fieldset disabled=\{!checkoutOpen\}/)
    })
})

describe('the pricing page: the sponsor door exists in both switch states', () => {
    it('renders the sponsor note unconditionally (not wrapped in checkoutOpen)', () => {
        assert.doesNotMatch(pricingPage, /checkoutOpen && \(\s*<p class="method-note">/)
        assert.match(pricingPage, /SPONSOR_LINK/)
    })

    it('closed copy names the separate placement and the closed booking state', () => {
        assert.match(pricingPage, />Sponsored slots<\/a> are a separate, labeled placement\. Booking opens at launch\./)
    })

    it('keeps the money bar word-for-word', () => {
        assert.match(pricingPage, /Money never buys a score, a rank, or a badge/)
        assert.match(pricingPage, /Paid placement is always labeled Sponsored/)
    })
})

describe('price strings equal backend paise (no invented amounts)', () => {
    const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`

    it('Boost and Newsletter equal SLOT_AMOUNTS_PAISE, in tiers and in the slot select', () => {
        const boost = backendSponsor.match(/'launch-boost':\s*(\d+)/)
        const news = backendSponsor.match(/newsletter:\s*(\d+)/)
        assert.ok(boost && news, 'backend declares both slot amounts')
        for (const [slot, amount] of [['Boost', boost[1]], ['Newsletter', news[1]]] as const) {
            const shown = inr(Number(amount))
            const hits = sponsorPage.split(shown).length - 1
            assert.ok(hits >= 2, `${slot} price ${shown} shown in tier card and slot select (found ${hits})`)
            void slot
        }
    })

    it('Claim your site equals the Razorpay verified amount', () => {
        const verified = backendRazorpay.match(/verified:\s*\{[^}]*amountPaise:\s*(\d+)/)
        assert.ok(verified, 'backend declares the verified amount')
        assert.ok(pricingPage.includes(inr(Number(verified[1]))), `pricing shows ${inr(Number(verified[1]))}`)
    })

    it('the checkout switch stays pinned false in render.yaml', () => {
        assert.match(renderYaml, /PUBLIC_CHECKOUT_OPEN\s*\n\s*value:\s*"false"/)
    })
})

describe('C3: sponsored stays neutral on money surfaces', () => {
    it('the .sponsored-tag rule uses only the neutral sponsored tokens', () => {
        const blocks = [...primitives.matchAll(/\.sponsored-tag\s*\{([\s\S]*?)\}/g)].map((m) => m[1])
        assert.ok(blocks.length >= 1, 'a .sponsored-tag rule exists')
        const css = blocks.join('\n')
        assert.match(css, /var\(--color-sponsored-fg\)/)
        assert.match(css, /var\(--color-sponsored-bg\)/)
        assert.match(css, /var\(--color-sponsored-border\)/)
        assert.doesNotMatch(css, /--color-(?:accent|success|warning|danger|blue|pick)/, 'no merit colour reaches the tag')
        assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'no literal colour in the tag rule')
    })

    it('the sponsored tokens resolve to neutral values in both themes', () => {
        for (const declaration of [
            '--color-sponsored-fg: var(--color-text-muted)',
            '--color-sponsored-bg: transparent',
            '--color-sponsored-border: var(--color-border)',
        ]) {
            assert.ok(tokens.split(declaration).length - 1 >= 2, `${declaration} declared in light and dark`)
        }
    })

    it('BoostSlot always labels, keeps its paid-aside identity and rank disclaimer', () => {
        assert.match(boostSlot, /<SponsoredTag showWhy \/>/)
        assert.match(boostSlot, /data-ad-slot="launch-boost"/)
        assert.match(boostSlot, /aria-label="Sponsored placement \(does not affect rank\)"/)
    })
})
