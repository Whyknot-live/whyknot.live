import { strict as assert } from 'node:assert';
import { afterEach, describe, it } from 'node:test';
import { cleanText, errorProps, mayCount, pageProps, setVisitsOff, startVisits, visitsAreOff } from './visits';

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

    function visit(host: string, timeZone: string) {
        const calls: { url: string; options: RequestInit; body: Record<string, unknown> }[] = [];
        const listeners: Record<string, (event: object) => void> = {};
        const values = {
            location: { hostname: host, href: `https://${host}/sites` },
            navigator: { userAgent: PHONE },
            document: { referrer: '' },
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

    it('sends one cookieless page view to the EU, without credentials', () => {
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
        for (let i = 0; i < 9; i++) listeners.error({ error: new Error('again') });
        assert.equal(calls.filter((call) => call.body.event === '$exception').length, 4);
    });
});
