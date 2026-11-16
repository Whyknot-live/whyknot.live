import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

const titlePages = [
    'sites/index', 'new/index', 'trending/index', 'collections/index', 'discover/index',
    'verified/index', 'editors-picks/index', 'rising/index', 'topics/index', 'search/index',
    'submit/index', 'verify/index', 'maker/claim/index', 'newsletter/index', 'pricing/index',
    'sponsor/index', 'launches/index', 'launches/week', 'launches/month', 'launches/rising',
    'launches/upcoming', 'launches/winners/index', 'launches/winners/[week]',
    'collections/[slug]', 'legal/methodology', 'badges', 'payment/success', 'payment/failure',
];

describe('public repair contracts', () => {
    for (const page of titlePages) {
        test(`${page} explicitly renders a page-level heading`, () => {
            expect(read(`src/pages/${page}.astro`)).toMatch(/<SectionHeader\s+level=\{1\}/);
        });
    }

    for (const page of ['about', 'contact', 'blog', 'careers', 'status', 'feedback']) {
        test(`${page} is a real page, not a home redirect`, () => {
            const path = `src/pages/${page}.astro`;
            expect(existsSync(new URL(`../${path}`, import.meta.url))).toBe(true);
            const source = read(path);
            expect(source).toContain('<Layout');
            expect(source).not.toContain('Astro.redirect');
        });
    }

    test('RSS has a static endpoint', () => {
        expect(existsSync(new URL('../src/pages/rss.xml.ts', import.meta.url))).toBe(true);
    });

    test('production head contains no active analytics loader', () => {
        expect(read('src/components/Head.astro')).not.toMatch(/googletagmanager|google-analytics|gtag\(/);
    });

    test('cookie settings reuse the accessible modal without inactive tracking switches', () => {
        const source = read('src/components/CookieConsent.astro');
        expect(source).toContain('<Modal');
        expect(source).not.toMatch(/cookie-analytics|cookie-marketing/);
        expect(read('src/styles/components/cookie-consent.css')).not.toContain('position: fixed');
        expect(read('src/layouts/Layout.astro')).toContain('data-modal-open="cookie-settings"');
    });

    test('paid pricing does not offer a pretend checkout', () => {
        expect(read('src/pages/pricing/index.astro')).not.toContain('<CheckoutButton');
        expect(read('src/pages/pricing/index.astro')).toContain('Checkout opens at launch');
    });

    test('sponsor booking is unavailable before launch', () => {
        const source = read('src/pages/sponsor/index.astro');
        expect(source).toContain('data-checkout-available="false"');
        expect(source).toContain('Checkout opens at launch');
        expect(source).toContain('<fieldset disabled');
        expect(source).toContain("form?.getAttribute('data-checkout-available') === 'true'");
    });

    test('sponsor tracking is explicitly disabled before launch', () => {
        const source = read('src/components/BoostSlot.astro');
        expect(source).toContain('const SPONSOR_TRACKING_ENABLED = false;');
        expect(source).toContain('if (!SPONSOR_TRACKING_ENABLED) return;');
    });

    test('design system is excluded from indexing', () => {
        expect(read('src/pages/design-system.astro')).toMatch(/<Layout\s+noindex\b/);
        expect(read('src/pages/sitemap.xml.ts')).not.toContain("url: '/design-system'");
    });
});
