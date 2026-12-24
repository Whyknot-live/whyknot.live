import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { afterEach, describe, it } from 'node:test';
import { answerGoogle, followOtherTab, GOOGLE_KEY, googleAllowed, resumeGoogle } from './google-analytics';

const names = ['window', 'location', 'document'] as const;
const real = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);

function visit(saved?: string, hostname = 'www.whyknot.live') {
    const data = new Map(saved === undefined ? [] : [[GOOGLE_KEY, saved]]);
    const store = {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
    };
    const scripts: { src?: string }[] = [];
    const written: string[] = [];
    const page: Record<string, unknown> = {};
    const values = {
        window: page,
        location: { hostname, origin: `https://${hostname}`, pathname: '/newsletter/confirm', search: '?token=secret' },
        document: {
            referrer: 'https://news.example/item?user=jo',
            createElement: () => ({}),
            head: { append: (script: object) => void scripts.push(script) },
            get cookie() {
                return '_ga=1; _ga_6YR39XYML4=2; theme=dark; _gallery=3';
            },
            set cookie(value: string) {
                written.push(value);
            },
        },
    };
    for (const [name, value] of Object.entries(values)) {
        Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    }
    const queue = () => ((page.dataLayer ?? []) as IArguments[]).map((entry) => Array.from(entry) as unknown[]);
    return { store, scripts, written, page, queue };
}

describe('Google Analytics waits for a yes', () => {
    afterEach(() => {
        for (const [name, descriptor] of real) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    });

    it('loads nothing without an answer, after a no, or with storage refused', () => {
        for (const saved of [undefined, 'no', '{"analytics":true}']) {
            const { store, scripts, queue } = visit(saved);
            resumeGoogle(store);
            assert.equal(scripts.length, 0, String(saved));
            assert.deepEqual(queue(), []);
        }
        const { scripts } = visit();
        resumeGoogle(null);
        assert.equal(scripts.length, 0);
    });

    it('loads once after a yes, keeps the yes, and never grants ad signals', () => {
        const { store, scripts, queue } = visit();
        assert.equal(answerGoogle(store, true), true);
        answerGoogle(store, true);
        assert.equal(googleAllowed(store), true);
        assert.equal(scripts.length, 1);
        assert.deepEqual(queue()[0], [
            'consent',
            'default',
            { analytics_storage: 'granted', ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied' },
        ]);
        assert.ok(!JSON.stringify(queue()).replace('"analytics_storage":"granted"', '').includes('"ad_storage":"granted"'));
        const config = queue().find(([command]) => command === 'config')?.[2] as Record<string, unknown>;
        assert.equal(config.page_location, 'https://www.whyknot.live/newsletter/confirm');
        assert.equal(config.page_referrer, 'https://news.example');
        assert.equal(config.allow_google_signals, false);
    });

    it('stops at once on a later no, remembers it, and deletes only its own cookies', () => {
        const { store, page, written, queue } = visit('yes');
        resumeGoogle(store);
        answerGoogle(store, false);
        assert.equal(store.getItem(GOOGLE_KEY), 'no');
        assert.equal(page['ga-disable-G-6YR39XYML4'], true);
        assert.deepEqual(queue().at(-1), ['consent', 'update', { analytics_storage: 'denied' }]);
        assert.ok(written.some((value) => value.startsWith('_ga=;')));
        assert.ok(written.some((value) => value.startsWith('_ga_6YR39XYML4=;')));
        assert.ok(!written.some((value) => /theme|_gallery/.test(value)));
    });

    it('stops when the no is said in another tab', () => {
        const { store, page, written } = visit('yes');
        resumeGoogle(store);
        followOtherTab({ key: 'theme', newValue: 'dark' });
        assert.equal(page['ga-disable-G-6YR39XYML4'], false);
        followOtherTab({ key: GOOGLE_KEY, newValue: 'no' });
        assert.equal(page['ga-disable-G-6YR39XYML4'], true);
        assert.ok(written.some((value) => value.startsWith('_ga=;')));
    });

    it('stops when another tab resets or clears the choice', () => {
        for (const event of [{ key: GOOGLE_KEY, newValue: null }, { key: null, newValue: null }]) {
            const { store, page } = visit('yes');
            resumeGoogle(store);
            followOtherTab(event);
            assert.equal(page['ga-disable-G-6YR39XYML4'], true);
        }
    });

    it('is not loaded on an address that carries a search, and cuts a report code', () => {
        for (const search of ['?q=private', '?s=a', '?search=a', '?query=a', '?keyword=a']) {
            const { store, scripts } = visit('yes');
            Object.assign(location, { search });
            resumeGoogle(store);
            assert.equal(scripts.length, 0, search);
        }
        const { store, queue } = visit('yes');
        Object.assign(location, { search: '', pathname: '/screener/report/scan_a1b2/' });
        resumeGoogle(store);
        const config = queue().find(([command]) => command === 'config')?.[2] as Record<string, unknown>;
        assert.equal(config.page_location, 'https://www.whyknot.live/screener/report/');
    });

    it('does not run off our own site, and says when the answer could not be kept', () => {
        const { store, scripts } = visit('yes', 'localhost');
        resumeGoogle(store);
        assert.equal(scripts.length, 0);
        visit();
        assert.equal(answerGoogle(null, false), false);
    });

    it('is the only file that names the Google script', () => {
        for (const file of ['../components/Head.astro', '../layouts/Layout.astro', '../components/CookieConsent.astro']) {
            assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), 'utf8'), /googletagmanager|gtag/);
        }
    });

    it('does nothing on a page with any query string, whatever the key', () => {
        for (const [pathname, search] of [
            ['/settings', '?x=1'],
            ['/pricing/', '?utm_source=news'],
            ['/pricing/', '?'],
        ]) {
            const { store, scripts } = visit('yes');
            Object.assign(location, { pathname, search });
            resumeGoogle(store);
            assert.equal(scripts.length, 0, `${pathname}${search}`);
        }
    });

    it('does nothing on private pages, the 404 page, or a pending launch after a yes', () => {
        for (const pathname of [
            '/account/signin/',
            '/edit/',
            '/payment/success/',
            '/submit/',
            '/newsletter/confirm/',
            '/verify/',
            '/maker/claim/',
            '/contact/',
            '/feedback/',
            '/screener/report/scan_a1b2/',
            '/sponsor/',
            '/launch-status/',
            '/404',
        ]) {
            const { store, scripts } = visit('yes');
            Object.assign(location, { pathname, search: '' });
            resumeGoogle(store);
            assert.equal(scripts.length, 0, pathname);
        }
        const unknown = visit('yes');
        Object.assign(location, { pathname: '/not-a-real-page', search: '' });
        Object.assign(document, { querySelector: (selector: string) => (selector === '.not-found' ? {} : null) });
        resumeGoogle(unknown.store);
        assert.equal(unknown.scripts.length, 0, '404 page');
        const pending = visit('yes');
        Object.assign(location, { pathname: '/launches/not-built-yet/', search: '' });
        Object.assign(document, { getElementById: (id: string) => (id === 'listing-root' ? {} : null) });
        resumeGoogle(pending.store);
        assert.equal(pending.scripts.length, 0, 'pending launch');
    });

    it('sends only the cleaned referrer, with no query or hash', () => {
        const { store, scripts, queue } = visit('yes');
        Object.assign(location, { pathname: '/pricing/', search: '' });
        Object.assign(document, { referrer: 'https://x.test/a?token=T#part' });
        resumeGoogle(store);
        assert.equal(scripts.length, 1);
        const config = queue().find(([command]) => command === 'config')?.[2] as Record<string, unknown>;
        assert.equal(config.page_referrer, 'https://x.test/a');
    });
});
