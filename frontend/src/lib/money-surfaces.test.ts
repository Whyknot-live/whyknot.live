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
 *
 * Hide-amounts interim (Jay, 12 Dec): while checkout is UNCONFIGURED every
 * ₹ amount is hidden on pricing + sponsor (names/periods/buttons and the
 * opening-at-launch label remain). Amounts return only behind the same
 * isCheckoutOpen gate; backend paise stay the truth and are not deleted.
 * The price-truth describe below is reworked for that: frontend-render
 * assertions invert for the closed state, backend assertions stay.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { sponsorSlotAvailabilityLabel, summariseSponsorAvailability, type SponsorSlotId } from './sponsor-availability';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

const sponsorPage = read('../pages/sponsor/index.astro');
const pricingPage = read('../pages/pricing/index.astro');
const primitives = read('../styles/components/primitives.css');
const tokens = read('../styles/tokens.css');
const boostSlot = read('../components/BoostSlot.astro');
const backendSponsor = read('../../../backend/src/routes/sponsor.ts');
const backendRazorpay = read('../../../backend/src/utils/razorpay.ts');
const renderYaml = read('../../../render.yaml');

/** The named refreshAvailability function scope in the sponsor page script. */
const refreshScope = (() => {
    const start = sponsorPage.indexOf('async function refreshAvailability');
    const end = sponsorPage.indexOf('slotSel?.addEventListener', start);
    return start > -1 && end > start ? sponsorPage.slice(start, end) : '';
})();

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
    };
}

describe('sponsor availability helper: no claim without a source', () => {
    it('summarises a real payload: open days counted per slot', () => {
        assert.deepStrictEqual(summariseSponsorAvailability(fixture(27), 'launch-boost'), {
            openDays: 27,
            windowDays: 30,
        });
        assert.deepStrictEqual(summariseSponsorAvailability(fixture(3, 'newsletter'), 'newsletter'), {
            openDays: 3,
            windowDays: 30,
        });
    });

    it('closed checkout shows no number and never the word open', () => {
        const label = sponsorSlotAvailabilityLabel({ checkoutOpen: false, summary: fixtureSummary(27) });
        assert.match(label, /Booking opens at launch/);
        assert.doesNotMatch(label, /\b\d+\b/, 'closed copy carries no count');
        assert.doesNotMatch(label, /\bopen\b/i, 'closed copy claims nothing open');
    });

    it('open checkout with a known payload states the derived count', () => {
        assert.strictEqual(
            sponsorSlotAvailabilityLabel({ checkoutOpen: true, summary: fixtureSummary(27) }),
            '27 of 30 days open',
        );
    });

    it('open checkout with zero open days downgrades to an honest none', () => {
        assert.strictEqual(
            sponsorSlotAvailabilityLabel({ checkoutOpen: true, summary: fixtureSummary(0) }),
            'No days open in the next 30 days.',
        );
    });

    it('unknown payloads downgrade: null, empty and malformed all say not shown', () => {
        for (const payload of [null, undefined, {}, { days: [] }, { days: 'nope' }, 'x', 42]) {
            assert.strictEqual(summariseSponsorAvailability(payload, 'launch-boost'), null);
        }
        const malformed = fixture(27);
        (malformed.days[3].slots['launch-boost'] as { available: unknown }).available = 'yes';
        assert.strictEqual(
            summariseSponsorAvailability(malformed, 'launch-boost'),
            null,
            'a non-boolean day makes the whole read unknown',
        );
        assert.strictEqual(
            sponsorSlotAvailabilityLabel({ checkoutOpen: true, summary: null }),
            'Availability is not shown yet.',
        );
    });

    it('non-boolean availability (1 / "yes") is unknown at helper level, never counted open (m1)', () => {
        for (const bad of [1, 'yes'] as const) {
            const payload = fixture(27);
            (payload.days[3].slots['launch-boost'] as { available: unknown }).available = bad;
            assert.strictEqual(
                summariseSponsorAvailability(payload, 'launch-boost'),
                null,
                `available=${JSON.stringify(bad)} must downgrade to unknown`,
            );
        }
    });

    it('window mismatch, duplicate dates and malformed dates are unknown; correct payload unchanged (m2)', () => {
        const good = fixture(27);
        assert.deepStrictEqual(summariseSponsorAvailability(good, 'launch-boost'), {
            openDays: 27,
            windowDays: 30,
        });

        for (const windowDays of [999, 29, 0] as const) {
            const payload = fixture(27);
            (payload as { windowDays: unknown }).windowDays = windowDays;
            assert.strictEqual(
                summariseSponsorAvailability(payload, 'launch-boost'),
                null,
                `windowDays=${windowDays} against 30 days must be unknown`,
            );
        }
        const noWindow = fixture(27);
        delete (noWindow as { windowDays?: unknown }).windowDays;
        assert.strictEqual(
            summariseSponsorAvailability(noWindow, 'launch-boost'),
            null,
            'missing windowDays must be unknown',
        );

        const duplicated = fixture(27);
        duplicated.days[1].date = duplicated.days[0].date;
        assert.strictEqual(
            summariseSponsorAvailability(duplicated, 'launch-boost'),
            null,
            'duplicate dates must be unknown',
        );

        for (const bad of ['not-a-date', '2026-13-01', '2026-02-30', 20261201, null] as const) {
            const payload = fixture(27);
            (payload.days[0] as { date: unknown }).date = bad;
            assert.strictEqual(
                summariseSponsorAvailability(payload, 'launch-boost'),
                null,
                `malformed date ${JSON.stringify(bad)} must be unknown`,
            );
        }
    });

    it('negative control: mutating the fixture flips the copy both ways', () => {
        const payload = fixture(27);
        const before = sponsorSlotAvailabilityLabel({
            checkoutOpen: true,
            summary: summariseSponsorAvailability(payload, 'launch-boost'),
        });
        // Take every remaining day: the open claim must collapse.
        for (const day of payload.days) day.slots['launch-boost'].available = false;
        const taken = sponsorSlotAvailabilityLabel({
            checkoutOpen: true,
            summary: summariseSponsorAvailability(payload, 'launch-boost'),
        });
        assert.strictEqual(before, '27 of 30 days open');
        assert.strictEqual(taken, 'No days open in the next 30 days.');
        // Free exactly one day: the count follows the source, not a copy constant.
        payload.days[9].slots['launch-boost'].available = true;
        assert.strictEqual(
            sponsorSlotAvailabilityLabel({
                checkoutOpen: true,
                summary: summariseSponsorAvailability(payload, 'launch-boost'),
            }),
            '1 of 30 days open',
        );
    });

    function fixtureSummary(openDays: number) {
        return summariseSponsorAvailability(fixture(openDays), 'launch-boost');
    }
});

describe('the sponsor page: cards carry the derived state, closed stays closed', () => {
    it('imports the helper in frontmatter and in the booking script (one logic source)', () => {
        const imports = sponsorPage.match(/from '\.\.\/\.\.\/lib\/sponsor-availability'/g) ?? [];
        assert.ok(imports.length >= 2, `helper imported twice (frontmatter + script), found ${imports.length}`);
        assert.match(sponsorPage, /sponsorSlotAvailabilityLabel/);
        assert.match(sponsorPage, /summariseSponsorAvailability/);
    });

    it('renders one availability line per card, keyed by slot', () => {
        assert.match(sponsorPage, /data-sponsor-availability-for=\{tier\.slot\}/);
    });

    it('server-renders the helper label, and an enquiry-only line for pinned week', () => {
        assert.match(sponsorPage, /sponsorSlotAvailabilityLabel\(\{\s*checkoutOpen,\s*summary:\s*null\s*\}\)/);
        assert.match(sponsorPage, /By enquiry only/, 'pinned week (no backend slot) claims no calendar days');
        assert.match(sponsorPage, /not in the booking calendar/);
    });

    it('paints card lines from the same availability fetch, behind the checkout gate (call order in refreshAvailability scope)', () => {
        assert.ok(refreshScope.length > 0, 'refreshAvailability function scope found');
        const gate = refreshScope.indexOf('if (!checkoutAvailable) return;');
        const fetchAt = refreshScope.indexOf('/api/sponsor/availability');
        const paint = refreshScope.indexOf('paintSlotAvailability(data);');
        assert.ok(gate > -1, 'the checkoutAvailable gate exists inside refreshAvailability');
        assert.ok(fetchAt > gate, 'availability is fetched only after the gate, inside refreshAvailability');
        assert.ok(paint > fetchAt, 'paintSlotAvailability(data) is called after the fetch, inside refreshAvailability');
        const catchAt = refreshScope.indexOf('} catch {');
        const paintNull = refreshScope.indexOf('paintSlotAvailability(null);');
        assert.ok(catchAt > paint, 'the fetch-error catch follows the success paint inside refreshAvailability');
        assert.ok(paintNull > catchAt, 'the error path paints unknown (null) inside the catch');
        const scriptAt = sponsorPage.indexOf('<script>');
        assert.ok(scriptAt > -1, 'a client script exists');
        assert.ok(
            sponsorPage.slice(scriptAt).includes('data-sponsor-availability-for'),
            'the script paints the card lines',
        );
    });

    it('booking note is conditional: closed says dates are not shown, open keeps the taken-dates line', () => {
        assert.match(
            sponsorPage,
            /checkoutOpen\s*\?\s*'Next 30 days, 1 slot\/day per type\. Taken dates are marked paid\.'/,
        );
        assert.match(sponsorPage, /'Booking opens at launch\. Dates are not shown yet\.'/);
    });

    it('fetch failure downgrades: disabled unknown date option, no pick-any-date offer', () => {
        assert.doesNotMatch(sponsorPage, /Pick any date/, 'unknown availability never offers a free date');
        assert.match(
            sponsorPage,
            /setDateOptions\(\[\{ value: '', label: 'Availability unavailable', disabled: true \}\]\)/,
        );
    });

    it('date picker requires strict-boolean available and disables the empty-days option (m1)', () => {
        assert.match(
            sponsorPage,
            /const available = info\?\.available === true/,
            'truthy non-booleans are not bookable in the picker',
        );
        assert.doesNotMatch(sponsorPage, /!!info\?\.available/, 'no truthiness coercion left in the picker');
        assert.match(sponsorPage, /setDateOptions\(\[\{ value: '', label: 'No dates available', disabled: true \}\]\)/);
        assert.doesNotMatch(
            sponsorPage,
            /label: 'No dates available', disabled: false/,
            'empty days[] never yields an enabled option',
        );
    });

    it('fetch error repaints the booking note without the taken-dates sentence (m1)', () => {
        assert.ok(refreshScope.length > 0, 'refreshAvailability function scope found');
        assert.match(sponsorPage, /id="sponsor-availability-note"/, 'the booking note element exists');
        const catchAt = refreshScope.indexOf('} catch {');
        const repaintAt = refreshScope.indexOf(
            "availabilityNote.textContent = 'Availability unavailable. Dates are not shown yet.'",
        );
        assert.ok(catchAt > -1, 'refreshAvailability has a fetch-error catch');
        assert.ok(repaintAt > catchAt, 'the booking note is repainted inside the fetch-error catch');
    });

    it('availability lines are a polite live region (m4: one paint per load)', () => {
        assert.match(
            sponsorPage,
            /<p class="card-tagline" data-sponsor-availability-for=\{tier\.slot\} aria-live="polite">/,
            'the painted availability <p> announces its one paint politely',
        );
    });

    it('closed form stays disabled behind the one switch', () => {
        assert.match(sponsorPage, /data-checkout-available=\{String\(checkoutOpen\)\}/);
        assert.match(sponsorPage, /<fieldset disabled=\{!checkoutOpen\}/);
    });
});

describe('the pricing page: the sponsor door exists in both switch states', () => {
    it('renders the sponsor note unconditionally (not wrapped in checkoutOpen)', () => {
        const doorStart = pricingPage.indexOf('<p class="method-note">\n            {checkoutOpen ? (');
        assert.ok(doorStart > -1, 'sponsor door <p> opens before the checkoutOpen ternary (ungated paragraph)');
        const doorEnd = pricingPage.indexOf('</p>', doorStart);
        assert.ok(doorEnd > doorStart, 'sponsor door block closes');
        const door = pricingPage.slice(doorStart, doorEnd);
        const anchors = door.split('href={SPONSOR_LINK.href}').length - 1;
        assert.strictEqual(anchors, 2, 'sponsor door anchor is present in BOTH switch branches');
        assert.match(door, /Buying a launch slot rather than a plan\?/, 'open branch keeps its sentence');
        assert.match(door, /\{SPONSOR_LINK\.label\}/, 'open branch keeps the sponsor link label');
        assert.match(
            door,
            />\s*Sponsored slots\s*<\/a>\s*are a separate,\s*labeled placement\. Booking opens at launch\./,
        );
        assert.doesNotMatch(pricingPage, /checkoutOpen && \(\s*<p class="method-note">/);
        assert.doesNotMatch(pricingPage, /checkoutOpen \? \(\s*<p class="method-note">/);
    });

    it('closed copy names the separate placement and the closed booking state', () => {
        assert.match(
            pricingPage,
            />\s*Sponsored slots\s*<\/a>\s*are a separate,\s*labeled placement\. Booking opens at launch\./,
        );
    });

    it('keeps the money bar word-for-word', () => {
        assert.match(pricingPage, /Money never buys a score, a rank, or a badge/);
        assert.match(pricingPage, /Paid placement is always labeled Sponsored/);
    });
});

describe('price strings equal backend paise (no invented amounts)', () => {
    const inr = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN')}`;

    it('Boost and Newsletter equal SLOT_AMOUNTS_PAISE, in tiers and in the slot select', () => {
        const boost = backendSponsor.match(/'launch-boost':\s*(\d+)/);
        const news = backendSponsor.match(/newsletter:\s*(\d+)/);
        assert.ok(boost && news, 'backend declares both slot amounts');
        const cases = [
            { name: 'Boost', amount: boost[1], selectValue: 'launch-boost', period: 'day' },
            { name: 'Newsletter', amount: news[1], selectValue: 'newsletter', period: 'issue' },
        ] as const;
        for (const { name, amount, selectValue, period } of cases) {
            const shown = inr(Number(amount));
            assert.match(
                sponsorPage,
                new RegExp(`name:\\s*'${name}',\\s*\\n\\s*price:\\s*'${shown}'`),
                `${name} tier card price is ${shown} (next to its tier name)`,
            );
            // Hide-amounts rework: the select label carries the amount ONLY in
            // the checkoutOpen branch; closed renders the plain name.
            assert.match(
                sponsorPage,
                new RegExp(
                    `\\{\\s*value: '${selectValue}',\\s*label: checkoutOpen\\s*\\?\\s*'${name} \\(${shown}/${period}\\)'\\s*:\\s*'${name}',?\\s*\\}`,
                ),
                `${name} slot-select amount ${shown} sits behind the checkoutOpen gate, plain name when closed`,
            );
        }
    });

    it('Claim your site equals the Razorpay verified amount', () => {
        const verified = backendRazorpay.match(/verified:\s*\{[^}]*amountPaise:\s*(\d+)/);
        assert.ok(verified, 'backend declares the verified amount');
        assert.ok(pricingPage.includes(inr(Number(verified[1]))), `pricing shows ${inr(Number(verified[1]))}`);
    });

    it('the checkout switch stays pinned false in render.yaml', () => {
        assert.match(renderYaml, /PUBLIC_CHECKOUT_OPEN\s*\n\s*value:\s*"false"/);
    });
});

describe('hide-amounts: no ₹ renders while checkout is unconfigured', () => {
    /**
     * Every ₹ in a page source must sit behind the gate: either in a TIERS
     * `price:` data declaration (rendered only when checkoutOpen, see the
     * price-render gates below) or inside the open branch of a
     * `checkoutOpen ?` / `checkoutAvailable ?` ternary. A bare rendered
     * amount — card, select label, or script string — fails this.
     */
    const everyRupeeGated = (source: string): boolean =>
        [...source.matchAll(/₹/g)].every((m) => {
            const before = source.slice(Math.max(0, (m.index ?? 0) - 90), m.index);
            return /(?:price:\s*'|checkoutOpen\s*\?\s*'|checkoutAvailable\s*\?\s*')[^']*$/.test(before);
        });

    it('every ₹ site on both money pages is gated (data declaration or open branch only)', () => {
        assert.strictEqual(
            everyRupeeGated(pricingPage),
            true,
            'pricing: amounts only in TIERS data, rendered behind checkoutOpen',
        );
        assert.strictEqual(
            everyRupeeGated(sponsorPage),
            true,
            'sponsor: amounts only in tiers/select/preselect open branches',
        );
    });

    it('pricing renders the paid price only when checkout is open (Free tier always shows)', () => {
        assert.match(
            pricingPage,
            /checkoutOpen \|\| !tier\.paid\)\s*&&\s*\(?\s*<strong/,
            'paid-tier price render is gated on checkoutOpen; the Free tier (paid=null) is exempt',
        );
    });

    it('sponsor cards and the preselect script string gate their amounts on the open state', () => {
        assert.match(
            sponsorPage,
            /\{checkoutOpen\s*&&\s*\(?\s*<strong style="font-size: var\(--text-2xl\)">\{tier\.price\}/,
        );
        assert.match(sponsorPage, /checkoutAvailable\s*\?\s*'Newsletter \(₹15,000\/issue\)'\s*:\s*'Newsletter'/);
        assert.match(sponsorPage, /checkoutAvailable\s*\?\s*'Boost \(₹2,500\/day\)'\s*:\s*'Boost'/);
    });

    it('negative control: a bare rendered ₹ amount fails the gate check, a gated one passes', () => {
        const bare =
            '<p><strong style="font-size: var(--text-2xl)">₹2,500</strong> <span class="card-tagline">per day</span></p>';
        assert.strictEqual(everyRupeeGated(bare), false, 'an ungated rendered amount must not pass');
        const gated = '<p>{checkoutOpen && <strong style="font-size: var(--text-2xl)">{tier.price}</strong>}</p>';
        assert.strictEqual(
            everyRupeeGated(gated.replace('{tier.price}', '₹2,500')),
            false,
            'even a gated render with a literal amount in markup is not the shipped shape (amounts live in data)',
        );
        const dataOnly = "price: '₹2,500',";
        assert.strictEqual(everyRupeeGated(dataOnly), true, 'the data declaration itself is the allowed site');
    });

    it('configured shape pinned without inventing amounts: gate ternaries + backend-equal data strings remain', () => {
        // The amounts still exist exactly once per surface as data (cross-checked
        // against backend paise in the price-truth describe) and return only
        // through these gates — no second hardcoded copy in render paths.
        assert.match(pricingPage, /const checkoutOpen = isCheckoutOpen\(import\.meta\.env\)/);
        assert.match(sponsorPage, /const checkoutOpen = isCheckoutOpen\(import\.meta\.env\)/);
        assert.match(
            renderYaml,
            /PUBLIC_CHECKOUT_OPEN\s*\n\s*value:\s*"false"/,
            'the one switch stays pinned false in render.yaml',
        );
    });
});

describe('payment success copy derives from purchase kind (J-19)', () => {
    const successPage = read('../pages/payment/success.astro');

    /** The slot-branch copy literal, or null when no sponsor branch exists. */
    const slotCopy = (source: string): string | null =>
        source.match(/if \(successPlan === 'sponsor'\) \{[^}]*textContent\s*=\s*'([^']+)'/)?.[1] ?? null;

    it('slot purchases get slot copy with no Claim-plan or entitlement claim', () => {
        const copy = slotCopy(successPage);
        assert.ok(copy, 'a sponsor branch sets the success description client-side');
        assert.match(copy, /Sponsored slot booked/);
        assert.doesNotMatch(
            copy,
            /Entitlement is active|Claim your site/,
            'slot copy must not claim a Claim plan/entitlement (J-19)',
        );
    });

    it('plan success copy is unchanged: server default still names the Claim plan + entitlement', () => {
        assert.match(successPage, /const plan = Astro\.url\.searchParams\.get\('plan'\) \?\? 'Claim your site'/);
        assert.match(successPage, /Entitlement is active/);
    });

    it('negative control: the pre-fix success page (no sponsor branch) fails the same check', () => {
        const fixture =
            "const plan = Astro.url.searchParams.get('plan') ?? 'Claim your site';\n// Plan: ${plan}. Entitlement is active.";
        assert.strictEqual(slotCopy(fixture), null);
    });
});

describe('C3: sponsored stays neutral on money surfaces', () => {
    it('the .sponsored-tag rule uses only the neutral sponsored tokens', () => {
        const blocks = [...primitives.matchAll(/\.sponsored-tag\s*\{([\s\S]*?)\}/g)].map((m) => m[1]);
        assert.ok(blocks.length >= 1, 'a .sponsored-tag rule exists');
        const css = blocks.join('\n');
        assert.match(css, /var\(--color-sponsored-fg\)/);
        assert.match(css, /var\(--color-sponsored-bg\)/);
        assert.match(css, /var\(--color-sponsored-border\)/);
        assert.doesNotMatch(
            css,
            /--color-(?:accent|success|warning|danger|blue|pick)/,
            'no merit colour reaches the tag',
        );
        assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'no literal colour in the tag rule');
    });

    it('the sponsored tokens resolve to neutral values in both themes', () => {
        for (const declaration of [
            '--color-sponsored-fg: var(--color-text-muted)',
            '--color-sponsored-bg: transparent',
            '--color-sponsored-border: var(--color-border)',
        ]) {
            assert.ok(tokens.split(declaration).length - 1 >= 2, `${declaration} declared in light and dark`);
        }
    });

    it('BoostSlot always labels, keeps its paid-aside identity and rank disclaimer', () => {
        assert.match(boostSlot, /<SponsoredTag showWhy \/>/);
        assert.match(boostSlot, /data-ad-slot="launch-boost"/);
        assert.match(boostSlot, /aria-label="Sponsored placement \(does not affect rank\)"/);
    });
});
