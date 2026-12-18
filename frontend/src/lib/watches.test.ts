import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractBlock, readSource, stripAstroComments, stripJsComments } from './guard-helpers';
import {
    ALERT_OPTIONS,
    DEVICE_KEY_STORAGE,
    DEFAULT_ALERTS,
    enabledAlerts,
    ensureDeviceKey,
    isValidDeviceKey,
    newDeviceKey,
    readDeviceKey,
    readWatch,
    readWatchCount,
    readWatchState,
    watchCountLabel,
    watchesUrl,
    writeWatch,
} from './watches';

type Call = { url: string; init?: RequestInit };

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

function recorder(response: () => Response): { fetchImpl: typeof fetch; calls: Call[] } {
    const calls: Call[] = [];
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return response();
    }) as unknown as typeof fetch;
    return { fetchImpl, calls };
}

function memoryStorage(initial: Record<string, string> = {}, options: { failWrites?: boolean } = {}) {
    const store = new Map(Object.entries(initial));
    return {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
            if (options.failWrites) throw new Error('quota');
            store.set(key, value);
        },
        dump: () => Object.fromEntries(store),
    };
}

const STATE = { count: 7, watching: true, alerts: { ...DEFAULT_ALERTS, digest: true } };

describe('device key', () => {
    it('is 32 random hex characters and differs between visits', () => {
        const first = newDeviceKey();
        const second = newDeviceKey();
        assert.match(String(first), /^[0-9a-f]{32}$/);
        assert.match(String(second), /^[0-9a-f]{32}$/);
        assert.notStrictEqual(first, second);
        assert.ok(isValidDeviceKey(first));
    });

    it('accepts exactly the 16 to 64 url-safe characters the server accepts', () => {
        assert.strictEqual(isValidDeviceKey('a'.repeat(15)), false);
        assert.strictEqual(isValidDeviceKey('a'.repeat(16)), true);
        assert.strictEqual(isValidDeviceKey('a'.repeat(64)), true);
        assert.strictEqual(isValidDeviceKey('a'.repeat(65)), false);
        assert.strictEqual(isValidDeviceKey('has space padded out'), false);
        assert.strictEqual(isValidDeviceKey('has/slash/padded/out'), false);
        assert.strictEqual(isValidDeviceKey(null), false);
    });

    it('reads a stored key and ignores a stored value the server would refuse', () => {
        const storage = memoryStorage({ [DEVICE_KEY_STORAGE]: 'a'.repeat(32) });
        assert.strictEqual(readDeviceKey(storage), 'a'.repeat(32));

        const stale = memoryStorage({ [DEVICE_KEY_STORAGE]: 'short' });
        assert.strictEqual(readDeviceKey(stale), null);
    });

    it('mints once, then reuses the same key', () => {
        const storage = memoryStorage();
        const first = ensureDeviceKey(storage);
        const second = ensureDeviceKey(storage);
        assert.strictEqual(first, second);
        assert.strictEqual(storage.dump()[DEVICE_KEY_STORAGE], first);
    });

    it('still returns a key when storage refuses a write, and survives storage being absent', () => {
        const locked = memoryStorage({}, { failWrites: true });
        const key = ensureDeviceKey(locked);
        assert.ok(isValidDeviceKey(key));
        assert.deepStrictEqual(locked.dump(), {});

        const absent = ensureDeviceKey(null);
        assert.ok(isValidDeviceKey(absent));
    });

    it('returns null, never a guessed key, when the browser has no crypto source', () => {
        assert.strictEqual(newDeviceKey(null), null);
    });
});

describe('watch urls', () => {
    it('trims trailing slashes and keeps the api prefix', () => {
        assert.strictEqual(
            watchesUrl('https://api.example.com//', 'acme'),
            'https://api.example.com/api/sites/acme/watches',
        );
    });

    it('encodes the slug so a crafted one cannot add a path segment', () => {
        assert.strictEqual(
            watchesUrl('https://api.example.com', 'a/b?c'),
            'https://api.example.com/api/sites/a%2Fb%3Fc/watches',
        );
    });
});

describe('answers', () => {
    it('reads a count and a full watch state, and refuses a count nobody could have measured', () => {
        assert.deepStrictEqual(readWatchState({ ok: true, ...STATE }), STATE);
        assert.strictEqual(readWatchState({ ok: true, ...STATE, count: -1 }), null);
        assert.strictEqual(readWatchState({ ok: true, ...STATE, count: 2.5 }), null);
        assert.strictEqual(readWatchState({ ok: true, ...STATE, count: '7' }), null);
        assert.strictEqual(readWatchState({ ok: false }), null);
        assert.strictEqual(readWatchState({ ok: true, count: 1 }), null);
        assert.strictEqual(readWatchState({ ok: true, ...STATE, alerts: { ...DEFAULT_ALERTS, reviews: 'yes' } }), null);
    });

    it('reads the keyless count and hides zero from the page', () => {
        assert.strictEqual(readWatchCount({ ok: true, count: 3 }), 3);
        assert.strictEqual(readWatchCount({ ok: true, count: 0 }), 0);
        assert.strictEqual(readWatchCount({ ok: true, count: -2 }), null);
        assert.strictEqual(readWatchCount({ ok: false }), null);

        assert.strictEqual(watchCountLabel(0), null);
        assert.strictEqual(watchCountLabel(1), '1 watching');
        assert.strictEqual(watchCountLabel(128), '128 watching');
        assert.strictEqual(watchCountLabel(-1), null);
        assert.strictEqual(watchCountLabel(1.5), null);
    });

    it('names only the alert choices that are on, in the same order as the panel', () => {
        assert.deepStrictEqual(enabledAlerts(DEFAULT_ALERTS), ['New reviews', 'Score changes', 'Verification changes']);
        assert.deepStrictEqual(enabledAlerts({ ...DEFAULT_ALERTS, digest: true }).at(-1), 'Weekly digest');
        assert.deepStrictEqual(enabledAlerts({ reviews: false, score: false, verification: false, digest: false }), []);
        assert.deepStrictEqual(
            ALERT_OPTIONS.map((option) => option.key),
            ['reviews', 'score', 'verification', 'digest'],
        );
    });
});

describe('talking to the server', () => {
    it('sends the device key in the header and reads the server state', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ ok: true, ...STATE }));
        const result = await readWatch({
            apiBase: 'https://api.example.com',
            slug: 'acme',
            deviceKey: 'a'.repeat(32),
            fetchImpl,
        });
        assert.deepStrictEqual(result, { kind: 'ok', state: STATE });
        assert.strictEqual(calls.length, 1);
        const headers = (calls[0].init?.headers ?? {}) as Record<string, string>;
        assert.strictEqual(headers['X-Watch-Key'], 'a'.repeat(32));
        assert.strictEqual(headers.Authorization, undefined);
    });

    it('turns an outage into its own result, never an empty count', async () => {
        const { fetchImpl } = recorder(() => jsonResponse({ ok: false }, 503));
        assert.deepStrictEqual(
            await readWatch({ apiBase: 'https://api.example.com', slug: 'acme', deviceKey: 'a'.repeat(32), fetchImpl }),
            { kind: 'unavailable' },
        );
    });

    it('reports a failed read as a status, including a thrown fetch', async () => {
        const { fetchImpl } = recorder(() => jsonResponse({}, 500));
        assert.deepStrictEqual(
            await readWatch({ apiBase: 'https://api.example.com', slug: 'acme', deviceKey: 'a'.repeat(32), fetchImpl }),
            { kind: 'failed', status: 500 },
        );
        const throwing = (async () => {
            throw new Error('offline');
        }) as unknown as typeof fetch;
        assert.deepStrictEqual(
            await readWatch({
                apiBase: 'https://api.example.com',
                slug: 'acme',
                deviceKey: 'a'.repeat(32),
                fetchImpl: throwing,
            }),
            { kind: 'failed', status: 0 },
        );
    });

    it('writes with PUT, the key header and the whole alert set, and returns the server state', async () => {
        const { fetchImpl, calls } = recorder(() => jsonResponse({ ok: true, ...STATE }));
        const result = await writeWatch({
            apiBase: 'https://api.example.com',
            slug: 'acme',
            deviceKey: 'b'.repeat(32),
            watching: true,
            alerts: { ...DEFAULT_ALERTS, digest: true },
            fetchImpl,
        });
        assert.deepStrictEqual(result, { kind: 'ok', state: STATE });
        const [call] = calls;
        assert.ok(call.init, 'the writer must send a request');
        assert.strictEqual(call.init.method, 'PUT');
        const body = JSON.parse(String(call.init.body)) as Record<string, unknown>;
        assert.strictEqual(body.watching, true);
        assert.deepStrictEqual(body.alerts, { ...DEFAULT_ALERTS, digest: true });
        assert.strictEqual((call.init.headers as Record<string, string>)['X-Watch-Key'], 'b'.repeat(32));
    });

    it('prints the server sentence for a refused write, and maps an outage and a throw', async () => {
        const refused = recorder(() =>
            jsonResponse({ ok: false, reason: 'Each alert choice must be true or false.' }, 400),
        );
        assert.deepStrictEqual(
            await writeWatch({
                apiBase: 'https://api.example.com',
                slug: 'acme',
                deviceKey: 'c'.repeat(32),
                watching: true,
                alerts: DEFAULT_ALERTS,
                fetchImpl: refused.fetchImpl,
            }),
            { kind: 'invalid', reason: 'Each alert choice must be true or false.' },
        );

        const outage = recorder(() => jsonResponse({ ok: false }, 503));
        assert.deepStrictEqual(
            await writeWatch({
                apiBase: 'https://api.example.com',
                slug: 'acme',
                deviceKey: 'c'.repeat(32),
                watching: true,
                alerts: DEFAULT_ALERTS,
                fetchImpl: outage.fetchImpl,
            }),
            { kind: 'unavailable' },
        );

        const throwing = (async () => {
            throw new Error('offline');
        }) as unknown as typeof fetch;
        assert.deepStrictEqual(
            await writeWatch({
                apiBase: 'https://api.example.com',
                slug: 'acme',
                deviceKey: 'c'.repeat(32),
                watching: true,
                alerts: DEFAULT_ALERTS,
                fetchImpl: throwing,
            }),
            { kind: 'failed', status: 0 },
        );
    });

    it('carries the alert email in the PUT body only when one is given', async () => {
        const withEmail = recorder(() =>
            jsonResponse({ ok: true, ...STATE, alertEmailConfirmed: false, alertEmailState: 'pending' }),
        );
        const result = await writeWatch({
            apiBase: 'https://api.example.com',
            slug: 'acme',
            deviceKey: 'd'.repeat(32),
            watching: true,
            alerts: DEFAULT_ALERTS,
            email: 'watcher@example.com',
            fetchImpl: withEmail.fetchImpl,
        });
        assert.deepStrictEqual(result, {
            kind: 'ok',
            state: { ...STATE, alertEmailConfirmed: false, alertEmailState: 'pending' },
        });
        const body = JSON.parse(String(withEmail.calls[0].init?.body)) as Record<string, unknown>;
        assert.strictEqual(body.email, 'watcher@example.com');

        const withoutEmail = recorder(() => jsonResponse({ ok: true, ...STATE }));
        await writeWatch({
            apiBase: 'https://api.example.com',
            slug: 'acme',
            deviceKey: 'd'.repeat(32),
            watching: true,
            alerts: DEFAULT_ALERTS,
            fetchImpl: withoutEmail.fetchImpl,
        });
        const bareBody = JSON.parse(String(withoutEmail.calls[0].init?.body)) as Record<string, unknown>;
        assert.strictEqual('email' in bareBody, false);
    });

    it('the AlertPrefs card offers a confirmed-email alert, never the old not-switched-on copy', () => {
        const hasConfirmedEmailCard = (src: string): boolean => {
            const clean = stripAstroComments(src);
            return (
                clean.includes('data-alert-email') &&
                clean.includes('data-alert-email-state') &&
                !clean.includes('not switched on yet')
            );
        };
        const source = readSource(import.meta.url, '../components/AlertPrefs.astro');
        assert.strictEqual(hasConfirmedEmailCard(source), true);
        assert.strictEqual(hasConfirmedEmailCard(`${source}\n<p>not switched on yet</p>`), false);
    });

    it('alertcopy-fix: email state copy never paints over an empty or unsaved email field', () => {
        const guardsEmptyOrUnsavedEmailState = (src: string): boolean => {
            const clean = stripAstroComments(src);
            const paint = extractBlock(clean, /function paintEmail\s*\(/);
            if (!paint) return false;
            const guardAt = paint.search(/=== ''/);
            const copyAt = paint.indexOf('Alert email confirmed');
            return (
                /function paintEmail\(card: Card, state: WatchState, emailDirty: boolean\)/.test(clean) &&
                /emailDirty/.test(paint) &&
                /\.trim\(\)/.test(paint) &&
                guardAt > -1 &&
                copyAt > guardAt &&
                /addEventListener\('input'[\s\S]{0,400}paintEmail\(/.test(clean)
            );
        };
        const source = readSource(import.meta.url, '../components/AlertPrefs.astro');
        assert.strictEqual(guardsEmptyOrUnsavedEmailState(source), true);
        assert.strictEqual(
            guardsEmptyOrUnsavedEmailState(source.replace("=== ''", '=== "never"')),
            false,
            'negative control: dropping the empty-field check must fail the guard',
        );
    });

    it('round-2 copy: one inbox instruction, coming-later only on undelivered types, scoped footer', () => {
        const hasHonestWatchAlertCopy = (prefsSrc: string, templateSrc: string, senderSrc: string): boolean => {
            const cleanPrefs = stripAstroComments(prefsSrc);
            const cleanTemplate = stripJsComments(templateSrc);
            const cleanSender = stripJsComments(senderSrc);
            return (
                (cleanPrefs.match(/check your inbox/g) ?? []).length <= 1 &&
                !cleanTemplate.includes("stay subscribed to the site's other alert choices") &&
                cleanTemplate.includes('confirmed ${safeKind}') &&
                cleanTemplate.includes('This email only covers ${safeKind}') &&
                cleanTemplate.includes('Unsubscribe from ${safeKind}') &&
                !cleanTemplate.includes('digest') &&
                !/alertKey:\s*'digest'/.test(cleanSender)
            );
        };
        for (const option of ALERT_OPTIONS) {
            if (option.key === 'digest') {
                assert.ok(
                    option.description.includes('(coming later)'),
                    'digest must carry the not-yet-delivering qualifier',
                );
            } else {
                assert.strictEqual(
                    option.description.includes('(coming later)'),
                    false,
                    `${option.key} delivers now, must not carry the coming-later qualifier`,
                );
            }
        }
        const prefs = readSource(import.meta.url, '../components/AlertPrefs.astro');
        const template = readSource(import.meta.url, '../../../backend/src/templates/watch-alert.ts');
        const sender = readSource(import.meta.url, '../../../backend/src/jobs/send-watch-alerts.ts');
        assert.strictEqual(hasHonestWatchAlertCopy(prefs, template, sender), true);
        assert.strictEqual(
            hasHonestWatchAlertCopy(prefs, `${template}\nconst x = 'digest';`, sender),
            false,
            'negative control: mentioning digest in watch-alert.ts must fail the guard',
        );
        assert.strictEqual(
            hasHonestWatchAlertCopy(prefs, template, `${sender}\nconst row = { alertKey: 'digest' };`),
            false,
            'negative control: claiming digest outbox rows in send-watch-alerts.ts must fail the guard',
        );
    });
});
