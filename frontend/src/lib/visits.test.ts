import { strict as assert } from 'node:assert';
import { afterEach, describe, it } from 'node:test';
import { cleanText, clickProps, errorProps, extrasOneIn, heatmapUrl, isPrivatePage, mayCount, pageProps, setVisitsOff, startVisits, visitsAreOff } from './visits';

const PHONE = 'Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36';

function memory() {
    const data = new Map<string, string>();
    return {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
        removeItem: (key: string) => void data.delete(key),
    };
}

describe('who is counted', () => {
    it('counts a visitor in India', () => {
        assert.equal(mayCount({ timeZone: 'Asia/Kolkata' }, memory()), true);
    });

    it('leaves out Europe, an unknown zone, Do Not Track and Global Privacy Control', () => {
        for (const timeZone of ['Europe/Berlin', 'Europe/London', 'Atlantic/Canary', 'Asia/Nicosia', undefined]) {
            assert.equal(mayCount({ timeZone }, null), false, String(timeZone));
        }
        assert.equal(mayCount({ timeZone: 'Asia/Kolkata', doNotTrack: '1' }, null), false);
        assert.equal(mayCount({ timeZone: 'Asia/Kolkata', globalPrivacyControl: true }, null), false);
    });

    it('respects the off switch, both ways', () => {
        const store = memory();
        assert.equal(setVisitsOff(store, true), true);
        assert.equal(visitsAreOff(store), true);
        assert.equal(mayCount({ timeZone: 'Asia/Kolkata' }, store), false);
        setVisitsOff(store, false);
        assert.equal(mayCount({ timeZone: 'Asia/Kolkata' }, store), true);
        assert.equal(setVisitsOff(null, true), false, 'refused storage is reported');
    });
});

describe('what is sent', () => {
    it('sends exactly the fields the privacy page names', () => {
        const props = pageProps(
            'https://www.whyknot.live/newsletter/confirm?token=secret#me',
            'https://news.example/item?user=jo',
            PHONE,
        );
        assert.deepEqual(props, {
            site: 'whyknot',
            $cookieless_mode: true,
            $process_person_profile: false,
            $raw_user_agent: PHONE,
            $host: 'www.whyknot.live',
            $pathname: '/newsletter/confirm',
            $current_url: 'https://www.whyknot.live/newsletter/confirm',
            $referring_domain: 'news.example',
            $device_type: 'Mobile',
        });
    });

    it('removes personal text from errors', () => {
        const text = cleanText(
            'No user jo.b+x@mail.example, call +91 98765 43210, https://a.example/x?token=abc, id 9f8e7d6c5b4a39281706f5e4',
        );
        assert.equal(text, 'No user [email] call [number], https://a.example/x id [code]');
    });

    it('reads Chrome and Safari stacks, newest call last, without link queries', () => {
        const chrome = new TypeError('x is undefined');
        chrome.stack =
            'TypeError: x is undefined\n    at open (https://www.whyknot.live/_astro/a.js?v=1:2:30)\n    at https://www.whyknot.live/_astro/b.js:4:5';
        const [first] = errorProps(chrome).$exception_list as { type: string; stacktrace: { frames: object[] } }[];
        assert.equal(first.type, 'TypeError');
        assert.deepEqual(
            first.stacktrace.frames.map((frame) => Object.values(frame).slice(2, 6)),
            [
                ['?', 'https://www.whyknot.live/_astro/b.js', 4, 5],
                ['open', 'https://www.whyknot.live/_astro/a.js', 2, 30],
            ],
        );
        const safari = new Error('no');
        safari.stack = 'open@https://www.whyknot.live/_astro/a.js:2:30';
        const [second] = errorProps(safari).$exception_list as { stacktrace: { frames: { function: string }[] } }[];
        assert.equal(second.stacktrace.frames[0].function, 'open');
        assert.ok(!('stacktrace' in (errorProps('plain text').$exception_list as object[])[0]));
    });

    it('never sends a referrer query or token', () => {
        const props = pageProps('https://www.whyknot.live/pricing/', 'https://x.test/a?token=T#part', PHONE);
        const json = JSON.stringify(props);
        assert.ok(!json.includes('token'));
        assert.ok(!json.includes('#part'));
        assert.equal(props.$referring_domain, 'x.test');
    });
});

describe('clicks and heatmaps', () => {
    const element = (tag: string, attributes: Record<string, string>, area?: string) => {
        const self = {
            tagName: tag.toUpperCase(),
            getAttribute: (name: string) => attributes[name] ?? null,
            closest: (selector: string): unknown => {
                if (selector.startsWith('a[href]')) return self;
                return area ? { tagName: area.toUpperCase() } : null;
            },
        };
        return self as unknown as Element;
    };

    it('says where a link leads, never its words, address codes or email', () => {
        const origin = 'https://www.whyknot.live';
        assert.deepEqual(clickProps(element('a', { href: '/sites/acme?token=secret', title: 'Jo' }, 'nav'), origin), {
            click_on: 'a',
            click_area: 'nav',
            click_to: '/sites/acme',
        });
        assert.equal(clickProps(element('a', { href: 'https://acme.example/jo/private' }), origin)?.click_to, 'acme.example');
        assert.equal(clickProps(element('a', { href: 'mailto:jo@acme.example' }), origin)?.click_to, 'mailto:');
        assert.deepEqual(clickProps(element('button', {}), origin), { click_on: 'button', click_area: 'page' });
    });

    it('files heatmaps under three exact addresses only', () => {
        assert.equal(heatmapUrl('https://www.whyknot.live/?a=1#b'), 'https://www.whyknot.live/');
        assert.equal(heatmapUrl('https://www.whyknot.live/pricing/'), 'https://www.whyknot.live/pricing');
        assert.equal(heatmapUrl('https://www.whyknot.live/sites/acme'), null);
    });

    it('leaves out pages where people sign in, pay or fill in a form', () => {
        for (const path of ['/account/signin', '/payment/success', '/submit', '/newsletter/confirm', '/edit', '/contact/']) {
            assert.equal(isPrivatePage(path), true, path);
        }
        for (const path of ['/', '/sites/acme', '/editors-picks', '/makers']) assert.equal(isPrivatePage(path), false, path);
    });

    it('covers the 404 page and pending launch shell as private, but not built launch pages', () => {
        assert.equal(isPrivatePage('/404'), true);
        const notFound = { querySelector: (selector: string) => (selector === '.not-found' ? {} : null) };
        assert.equal(isPrivatePage('/unknown-path', notFound), true);
        const pending = { getElementById: (id: string) => (id === 'listing-root' ? {} : null) };
        assert.equal(isPrivatePage('/launches/not-built-yet/', pending), true);
        assert.equal(isPrivatePage('/launches/not-built-yet/'), false);
    });
});

describe('addresses end in a slash now', () => {
    const origin = 'https://www.whyknot.live';

    it('still files each heatmap under the address listed in PostHog', () => {
        assert.equal(heatmapUrl(`${origin}/`), `${origin}/`);
        assert.equal(heatmapUrl(`${origin}/pricing/`), `${origin}/pricing`);
        assert.equal(heatmapUrl(`${origin}/launches/?tab=1`), `${origin}/launches`);
        assert.equal(heatmapUrl(`${origin}/launches/some-launch/`), null);
    });

    it('still knows the private pages', () => {
        for (const path of ['/account/signin/', '/edit/', '/payment/success/', '/submit/', '/newsletter/confirm/', '/verify/', '/maker/claim/', '/contact/', '/feedback/', '/screener/report/scan_a1b2/', '/sponsor/', '/launch-status/']) {
            assert.equal(isPrivatePage(path), true, path);
        }
        for (const path of ['/', '/pricing/', '/launches/', '/sites/', '/submitted-sites/']) assert.equal(isPrivatePage(path), false, path);
    });

    it('names a click target the same way the page view will, without a report code', () => {
        const link = (href: string) => ({ tagName: 'A', getAttribute: () => href, closest: (s: string) => (s.startsWith('a[href]') ? link(href) : null) }) as unknown as Element;
        for (const href of ['/pricing/', '/sites/arcade/']) {
            assert.equal(clickProps(link(href), origin)?.click_to, pageProps(`${origin}${href}`, '', 'x').$pathname);
        }
        assert.equal(clickProps(link('/screener/report/scan_a1b2/'), origin)?.click_to, '/screener/report/');
        assert.equal(pageProps(`${origin}/screener/report/scan_a1b2/`, '', 'x').$current_url, `${origin}/screener/report/`);
        assert.equal(cleanText(`failed at ${origin}/screener/report/scan_a1b2/`), `failed at ${origin}/screener/report/`);
    });
});

describe('startVisits', () => {
    const names = ['location', 'navigator', 'document', 'localStorage', 'fetch', 'addEventListener', 'Intl'] as const;
    const real = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
    afterEach(() => {
        for (const [name, descriptor] of real) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else Reflect.deleteProperty(globalThis, name);
        }
    });

    function visit(host: string, timeZone: string, path = '/sites', marks: Record<string, unknown> = {}) {
        const calls: { url: string; options: RequestInit; body: Record<string, unknown> }[] = [];
        const listeners: Record<string, (event: object) => void> = {};
        const values = {
            location: { hostname: host, href: `https://${host}${path}`, pathname: path, origin: `https://${host}` },
            navigator: { userAgent: PHONE },
            document: { referrer: '', ...marks },
            localStorage: memory(),
            fetch: (url: string, options: RequestInit) => {
                calls.push({ url, options, body: JSON.parse(String(options.body)) });
                return Promise.reject(new Error('offline'));
            },
            addEventListener: (name: string, run: (event: object) => void) => void (listeners[name] = run),
            Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone }) }) },
        };
        for (const [name, value] of Object.entries(values)) {
            Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
        }
        return { calls, listeners, store: values.localStorage };
    }

    it('sends one cookieless page view to the US, without credentials', () => {
        const { calls } = visit('www.whyknot.live', 'Asia/Kolkata');
        startVisits('key');
        assert.equal(calls.length, 1);
        assert.equal(calls[0].url, 'https://us.i.posthog.com/i/v0/e/');
        assert.equal(calls[0].options.credentials, 'omit');
        assert.equal(calls[0].body.event, '$pageview');
        assert.equal(calls[0].body.distinct_id, '$posthog_cookieless');
    });

    it('sends nothing without a key, off our own site, or from Europe', () => {
        const none = visit('www.whyknot.live', 'Asia/Kolkata');
        startVisits(undefined);
        assert.equal(none.calls.length, 0);
        for (const [host, zone] of [['localhost', 'Asia/Kolkata'], ['notwhyknot.live', 'Asia/Kolkata'], ['www.whyknot.live', 'Europe/Paris']]) {
            const { calls } = visit(host, zone);
            startVisits('key');
            assert.equal(calls.length, 0, `${host} ${zone}`);
        }
    });

    it('reads the share: every page load by default, and few when the setting is wrong', () => {
        assert.deepEqual([undefined, '', '1', '5', '30'].map(extrasOneIn), [1, 1, 1, 5, 30]);
        assert.deepEqual(['0', '-5', '0.2', 'all', '1e9'].map(extrasOneIn), [30, 30, 30, 30, 30]);
    });

    it('sends at most three extras a page load, only for the chosen share, and none on a sign-in page', () => {
        const random = Math.random;
        const extra = {
            Element: class {
                tagName = 'BUTTON';
                getAttribute() {
                    return null;
                }
                closest(selector: string) {
                    return selector.startsWith('a[href]') ? this : null;
                }
            },
            innerHeight: 700,
            innerWidth: 1000,
            scrollX: 0,
            scrollY: 350,
        };
        const before = Object.keys(extra).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
        try {
            for (const [path, setting, dice, expected] of [
                ['/pricing', '1', 0.99, ['$pageview', 'click', 'click', '$$heatmap', '$pageleave']],
                ['/pricing', '5', 0.19, ['$pageview', 'click', 'click', '$$heatmap', '$pageleave']],
                ['/pricing', '5', 0.21, ['$pageview', '$$heatmap']],
                ['/account/signin', '1', 0, ['$pageview']],
            ] as const) {
                const { calls, listeners } = visit('www.whyknot.live', 'Asia/Kolkata', path);
                for (const [name, value] of Object.entries(extra)) {
                    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
                }
                Object.assign(document, { documentElement: { scrollHeight: 1400 } });
                Math.random = () => dice;
                startVisits('key', setting);
                for (let i = 0; i < 9; i++) listeners.click?.({ target: new extra.Element(), clientX: 10, clientY: 20 });
                listeners.pagehide({});
                listeners.pagehide({});
                assert.deepEqual(calls.map((call) => call.body.event).filter((name) => name !== '$web_vitals' || path === '/account/signin'), expected);
                const extras = calls.filter((call) => !['$pageview', '$$heatmap'].includes(String(call.body.event)));
                assert.ok(extras.length <= 3, `${extras.length} extras`);
                for (const call of extras) {
                    assert.equal((call.body.properties as Record<string, unknown>).extras_one_in, Number(setting));
                }
            }
        } finally {
            Math.random = random;
            for (const [name, descriptor] of before) {
                if (descriptor) Object.defineProperty(globalThis, name, descriptor);
                else Reflect.deleteProperty(globalThis, name);
            }
        }
    });

    it('files an unknown page as /404 and a pending launch as /launch-status/', () => {
        const unknown = visit('www.whyknot.live', 'Asia/Kolkata', '/no-such-page/', {
            querySelector: (selector: string) => (selector === '.not-found' ? {} : null),
        });
        startVisits('key');
        assert.equal(unknown.calls.length, 1);
        const first = unknown.calls[0].body.properties as Record<string, unknown>;
        assert.equal(first.$pathname, '/404');
        assert.equal(first.$current_url, 'https://www.whyknot.live/404');
        const pending = visit('www.whyknot.live', 'Asia/Kolkata', '/launches/not-built-yet/', {
            getElementById: (id: string) => (id === 'listing-root' ? {} : null),
        });
        startVisits('key');
        assert.equal(pending.calls.length, 1);
        const second = pending.calls[0].body.properties as Record<string, unknown>;
        assert.equal(second.$pathname, '/launch-status/');
        assert.equal(second.$current_url, 'https://www.whyknot.live/launch-status/');
    });

    it('sends no part of a crash message, only its type and top code location', () => {
        const { calls, listeners } = visit('www.whyknot.live', 'Asia/Kolkata');
        startVisits('key');
        const crash = new TypeError('my password is hunter2');
        crash.stack = 'TypeError: my password is hunter2\n    at submit (https://www.whyknot.live/_astro/form.js?v=1:12:34)';
        listeners.error({ error: crash });
        const call = calls.find((entry) => entry.body.event === '$exception');
        assert.ok(call, 'the crash is reported');
        const body = JSON.stringify(call.body);
        assert.ok(!body.includes('hunter2'));
        assert.ok(!body.includes('password'));
        const item = (
            call.body.properties as {
                $exception_list: {
                    type: string;
                    stacktrace: { frames: { filename: string; lineno: number; colno: number }[] };
                }[];
            }
        ).$exception_list[0];
        assert.equal(item.type, 'TypeError');
        const top = item.stacktrace.frames.at(-1);
        assert.equal(top?.filename, 'https://www.whyknot.live/_astro/form.js');
        assert.equal(top?.lineno, 12);
        assert.equal(top?.colno, 34);
    });

    it('reports at most five crashes a page, skips extensions, and stops when switched off', () => {
        const { calls, listeners, store } = visit('www.whyknot.live', 'Asia/Kolkata');
        startVisits('key');
        const extension = new Error('theirs');
        extension.stack = 'at x (chrome-extension://abc/x.js:1:1)';
        listeners.error({ error: extension });
        listeners.error({ error: null });
        assert.equal(calls.length, 1);
        listeners.unhandledrejection({ reason: new Error('ours') });
        setVisitsOff(store, true);
        listeners.error({ error: new Error('after the switch') });
        assert.equal(calls.length, 2);
        setVisitsOff(store, false);
        for (let i = 0; i < 9; i++) listeners.error({ error: new Error(`again ${i}`) });
        listeners.error({ error: new Error('again 0') });
        assert.equal(calls.filter((call) => call.body.event === '$exception').length, 4);
    });
});

// Joined from safe-path.test.ts
import { safePath } from './safe-path';
describe('safePath', () => {
    it('drops the code of a report, with or without the slash, and keeps every other address', () => {
        assert.equal(safePath('/screener/report/scan_a1b2/'), '/screener/report/');
        assert.equal(safePath('https://www.whyknot.live/screener/report/scan_a1b2'), 'https://www.whyknot.live/screener/report/');
        assert.equal(safePath('https://www.whyknot.live/screener/report/scan_a1b2:12:4'), 'https://www.whyknot.live/screener/report/:12:4');
        assert.equal(safePath('/pricing/'), '/pricing/');
    });
});
