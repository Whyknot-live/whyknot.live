import { describe, it } from 'node:test';
import assert from 'node:assert';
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

    it('the AlertPrefs card offers a confirmed-email alert, never the old not-switched-on copy', async () => {
        const { readFileSync } = await import('node:fs');
        const source = readFileSync(new URL('../components/AlertPrefs.astro', import.meta.url), 'utf8');
        assert.ok(source.includes('data-alert-email'), 'the card must carry the alert email input');
        assert.ok(source.includes('data-alert-email-state'), 'the card must show the confirm state');
        assert.strictEqual(source.includes('not switched on yet'), false, 'stale no-mail copy must be gone');
    });

    it('alertcopy-fix: email state copy never paints over an empty or unsaved email field', async () => {
        // Deliberate pin (alertcopy-fix defect 1): the server never returns the alert
        // address itself — state only (`backend/src/utils/watches.ts` toWatchState,
        // "Confirmation state only, never the address") — so the confirmed/pending
        // line may describe the field only while the field actually holds the
        // address that state belongs to: non-empty and not edited since the save.
        const { readFileSync } = await import('node:fs');
        const source = readFileSync(new URL('../components/AlertPrefs.astro', import.meta.url), 'utf8');
        const paintStart = source.indexOf('function paintEmail');
        const paintEnd = source.indexOf('function emailMessageFor', paintStart);
        assert.ok(paintStart >= 0 && paintEnd > paintStart, 'paintEmail must exist');
        const paint = source.slice(paintStart, paintEnd);
        assert.match(
            paint,
            /function paintEmail\(card: Card, state: WatchState, emailDirty: boolean\)/,
            'paintEmail must know whether the field was edited since the last server state',
        );
        assert.match(paint, /emailDirty/, 'paintEmail must suppress state copy for an unsaved edit');
        assert.match(paint, /\.trim\(\)/, 'paintEmail must read the trimmed field value');
        assert.match(paint, /=== ''/, 'paintEmail must suppress state copy for an empty field');
        const guardAt = paint.search(/=== ''/);
        const copyAt = paint.indexOf('Alert email confirmed');
        assert.ok(copyAt > guardAt, 'the empty-field guard must precede the confirmed copy');
        assert.match(
            source,
            /addEventListener\('input'[\s\S]{0,400}paintEmail\(/,
            'editing the field must repaint at once, so stale state copy clears before the next save',
        );
    });

    it('round-2 copy: one inbox instruction, coming-later only on undelivered types, scoped footer', async () => {
        const { readFileSync } = await import('node:fs');
        const prefs = readFileSync(new URL('../components/AlertPrefs.astro', import.meta.url), 'utf8');
        assert.ok(
            (prefs.match(/check your inbox/g) ?? []).length <= 1,
            'the inbox instruction must appear at most once (no duplicated status line)',
        );
        // Deliberate pin update (alertcopy unit): score + verification now deliver
        // (alert-slices d218352 — rescan score move, recheck badge flip), so only
        // digest, which has no event/trigger yet, keeps the coming-later qualifier.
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
        const template = readFileSync(
            new URL('../../../backend/src/templates/watch-alert.ts', import.meta.url),
            'utf8',
        );
        assert.strictEqual(
            template.includes("stay subscribed to the site's other alert choices"),
            false,
            'the footer must not imply other alert types deliver',
        );
        // Deliberate pin update (alert-slices round 2, grade 9141297a79 red): the footer
        // no longer hardcodes "confirmed review alerts" — it scopes per alert kind via
        // safeKind, which is the same honesty at per-type grain. Pinned equivalently:
        assert.ok(
            template.includes('confirmed ${safeKind}'),
            'the footer must scope confirmation to the specific alert kind',
        );
        assert.ok(
            template.includes('This email only covers ${safeKind}'),
            'the footer must scope this email to only that kind',
        );
        assert.ok(template.includes('Unsubscribe from ${safeKind}'), 'per-kind unsubscribe wording must be present');
        assert.strictEqual(
            template.includes('digest'),
            false,
            'the template must carry no digest copy: digest delivery is deferred (no event source), never implied',
        );
        const sender = readFileSync(new URL('../../../backend/src/jobs/send-watch-alerts.ts', import.meta.url), 'utf8');
        assert.strictEqual(
            /alertKey:\s*'digest'/.test(sender),
            false,
            'the sender must never claim a digest outbox row while digest delivery is deferred',
        );
    });
});
