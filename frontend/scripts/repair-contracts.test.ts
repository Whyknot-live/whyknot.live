import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readSource, stripAstroComments, stripCssComments, stripJsComments } from '../src/lib/guard-helpers';

const read = (path: string) => readSource(import.meta.url, `../${path}`);

const titlePages = [
    'sites/index',
    'new/index',
    'trending/index',
    'collections/index',
    'discover/index',
    'verified/index',
    'editors-picks/index',
    'rising/index',
    'topics/index',
    'search/index',
    'submit/index',
    'verify/index',
    'maker/claim/index',
    'newsletter/index',
    'pricing/index',
    'sponsor/index',
    'launches/index',
    'launches/week',
    'launches/month',
    'launches/rising',
    'launches/upcoming',
    'launches/winners/index',
    'launches/winners/[week]',
    'collections/[slug]',
    'legal/methodology',
    'badges',
    'payment/success',
    'payment/failure',
];

const hasPageLevelHeading = (source: string): boolean =>
    /<SectionHeader\s+level=\{1\}/.test(stripAstroComments(source));

const isRealNonRedirectPage = (source: string): boolean => {
    const clean = stripAstroComments(source);
    return clean.includes('<Layout') && !clean.includes('Astro.redirect');
};

const hasNoActiveAnalyticsLoader = (source: string): boolean =>
    !/googletagmanager|google-analytics|gtag\(/.test(stripAstroComments(source));

const hasSafeCookieConsent = (consent: string, css: string, layout: string): boolean => {
    const cleanConsent = stripAstroComments(consent);
    const cleanCss = stripCssComments(css);
    const cleanLayout = stripAstroComments(layout);
    return (
        cleanConsent.includes('<Modal') &&
        !/cookie-analytics|cookie-marketing/.test(cleanConsent) &&
        !cleanCss.includes('position: fixed') &&
        cleanLayout.includes('data-modal-open="cookie-settings"')
    );
};

const hasGatedPricingCheckout = (pricing: string, renderYaml: string): boolean => {
    const cleanPricing = stripAstroComments(pricing);
    return (
        cleanPricing.includes('CheckoutButton') &&
        cleanPricing.includes('isCheckoutOpen') &&
        cleanPricing.includes("from '../../lib/checkout'") &&
        cleanPricing.includes('checkoutNote(') &&
        /- key: PUBLIC_CHECKOUT_OPEN\s*\n\s*value: "false"/.test(renderYaml)
    );
};

const hasClosedSponsorBooking = (source: string): boolean => {
    const clean = stripAstroComments(source);
    return (
        clean.includes('isCheckoutOpen') &&
        clean.includes('data-checkout-available={String(checkoutOpen)}') &&
        clean.includes('<fieldset disabled={!checkoutOpen}') &&
        clean.includes('Checkout opens at launch') &&
        clean.includes("form?.getAttribute('data-checkout-available') === 'true'")
    );
};

const hasDisabledSponsorTracking = (source: string): boolean => {
    const clean = stripAstroComments(source);
    return (
        clean.includes('const SPONSOR_TRACKING_ENABLED = false;') &&
        clean.includes('if (!SPONSOR_TRACKING_ENABLED) return;')
    );
};

const excludesDesignSystemFromIndexing = (designSystem: string, sitemap: string): boolean =>
    /<Layout\s+noindex\b/.test(stripAstroComments(designSystem)) &&
    !stripJsComments(sitemap).includes("url: '/design-system'");

describe('public repair contracts', () => {
    for (const page of titlePages) {
        it(`${page} explicitly renders a page-level heading`, () => {
            assert.strictEqual(hasPageLevelHeading(read(`src/pages/${page}.astro`)), true);
        });
    }

    it('negative control: commented or level-2 SectionHeader fails the heading guard', () => {
        assert.strictEqual(hasPageLevelHeading('<!-- <SectionHeader level={1} /> -->'), false);
        assert.strictEqual(hasPageLevelHeading('<SectionHeader level={2} title="x" />'), false);
    });

    for (const page of ['about', 'contact', 'blog', 'careers', 'status', 'feedback']) {
        it(`${page} is a real page, not a home redirect`, () => {
            const path = `src/pages/${page}.astro`;
            assert.strictEqual(existsSync(new URL(`../${path}`, import.meta.url)), true);
            assert.strictEqual(isRealNonRedirectPage(read(path)), true);
        });
    }

    it('negative control: a page calling Astro.redirect fails the real-page guard', () => {
        assert.strictEqual(isRealNonRedirectPage('---\nreturn Astro.redirect("/")\n---\n<Layout />'), false);
    });

    it('RSS has a static endpoint', () => {
        assert.strictEqual(existsSync(new URL('../src/pages/rss.xml.ts', import.meta.url)), true);
    });

    it('production head contains no active analytics loader', () => {
        assert.strictEqual(hasNoActiveAnalyticsLoader(read('src/components/Head.astro')), true);
    });

    it('negative control: an active gtag or googletagmanager script fails the head guard', () => {
        assert.strictEqual(hasNoActiveAnalyticsLoader('<script>gtag("config", "G-123")</script>'), false);
        assert.strictEqual(hasNoActiveAnalyticsLoader('<!-- googletagmanager removed --><head></head>'), true);
    });

    it('cookie settings reuse the accessible modal without inactive tracking switches', () => {
        assert.strictEqual(
            hasSafeCookieConsent(
                read('src/components/CookieConsent.astro'),
                read('src/styles/components/cookie-consent.css'),
                read('src/layouts/Layout.astro'),
            ),
            true,
        );
    });

    it('negative control: fixed-position cookie bar or tracking toggle fails the cookie guard', () => {
        assert.strictEqual(
            hasSafeCookieConsent(
                '<Modal><input id="cookie-analytics" /></Modal>',
                '.c {}',
                'data-modal-open="cookie-settings"',
            ),
            false,
        );
        assert.strictEqual(
            hasSafeCookieConsent('<Modal />', '.c { position: fixed; }', 'data-modal-open="cookie-settings"'),
            false,
        );
    });

    // Jay's pick, 5 Dec 2026: the plans point at checkout on deploy day, built now behind one
    // switch. The guard that matters is that no build can sell without that switch, so it reads
    // the switch and the repo default instead of forbidding the button outright.
    it('paid pricing offers a checkout only behind the deploy switch', () => {
        assert.strictEqual(
            hasGatedPricingCheckout(read('src/pages/pricing/index.astro'), read('../render.yaml')),
            true,
        );
    });

    it('negative control: flipping PUBLIC_CHECKOUT_OPEN default to true fails the pricing guard', () => {
        assert.strictEqual(
            hasGatedPricingCheckout(
                read('src/pages/pricing/index.astro'),
                '- key: PUBLIC_CHECKOUT_OPEN\n  value: "true"',
            ),
            false,
        );
    });

    it('sponsor booking stays closed until the switch opens', () => {
        assert.strictEqual(hasClosedSponsorBooking(read('src/pages/sponsor/index.astro')), true);
    });

    it('negative control: removing disabled fieldset from sponsor booking fails the guard', () => {
        const broken = read('src/pages/sponsor/index.astro').replace('<fieldset disabled={!checkoutOpen}', '<fieldset');
        assert.strictEqual(hasClosedSponsorBooking(broken), false);
    });

    it('sponsor tracking is explicitly disabled before launch', () => {
        assert.strictEqual(hasDisabledSponsorTracking(read('src/components/BoostSlot.astro')), true);
    });

    it('negative control: enabling SPONSOR_TRACKING_ENABLED fails the tracking guard', () => {
        assert.strictEqual(
            hasDisabledSponsorTracking('const SPONSOR_TRACKING_ENABLED = true; if (!SPONSOR_TRACKING_ENABLED) return;'),
            false,
        );
    });

    it('design system is excluded from indexing', () => {
        assert.strictEqual(
            excludesDesignSystemFromIndexing(read('src/pages/design-system.astro'), read('src/pages/sitemap.xml.ts')),
            true,
        );
    });

    it('negative control: removing noindex or listing /design-system in sitemap fails the guard', () => {
        assert.strictEqual(excludesDesignSystemFromIndexing('<Layout title="DS" />', 'const pages = []'), false);
        assert.strictEqual(
            excludesDesignSystemFromIndexing('<Layout noindex />', "const pages = [{ url: '/design-system' }]"),
            false,
        );
    });
});
