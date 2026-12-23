import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { flushMicrotasks, setupDom, type DomTestEnv } from './dom-test-helper';
import { bootWatchButtons, initWatchButtons } from './watch-button';

function watchHtml(slug = 'acme'): string {
    return `
        <div class="watch-wrap" data-watch-wrap data-slug="${slug}">
            <button type="button" class="watch-btn" data-watch-btn aria-pressed="false" aria-label="Watch updates for Acme">
                <span class="watch-label">Watch</span>
                <span class="watch-count" data-watch-count hidden></span>
            </button>
            <p class="watch-note" data-watch-note role="status" aria-live="polite"></p>
        </div>
    `;
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

describe('WatchButton controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('loads watch state, toggles via PUT with alert preferences, and dispatches wk-watch-state', async () => {
        env = setupDom({
            html: `
                ${watchHtml('acme')}
                <div data-alert-prefs data-slug="acme">
                    <button type="button" data-switch data-pref-id="reviews" aria-checked="true"></button>
                    <button type="button" data-switch data-pref-id="score" aria-checked="false"></button>
                </div>
            `,
        });

        const calls: Array<{ method: string; body?: Record<string, unknown> }> = [];
        const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
            const method = init?.method ?? 'GET';
            const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
            calls.push({ method, body });
            if (method === 'GET') {
                return jsonResponse({
                    ok: true,
                    count: 3,
                    watching: false,
                    alerts: { reviews: true, score: true, verification: true, digest: false },
                });
            }
            return jsonResponse({
                ok: true,
                count: 4,
                watching: true,
                alerts: { reviews: true, score: false, verification: true, digest: false },
            });
        }) as unknown as typeof fetch;

        const events: Array<{ slug: string; watching: boolean; count: number }> = [];
        document.addEventListener('wk-watch-state', (e) => {
            const detail = (e as CustomEvent<{ slug: string; state: { watching: boolean; count: number } }>).detail;
            events.push({ slug: detail.slug, watching: detail.state.watching, count: detail.state.count });
        });

        await initWatchButtons({ apiBase: 'https://api.example.com', fetchImpl });

        const btn = document.querySelector('[data-watch-btn]') as HTMLButtonElement;
        const label = document.querySelector('.watch-label') as HTMLElement;
        const count = document.querySelector('[data-watch-count]') as HTMLElement;
        const note = document.querySelector('[data-watch-note]') as HTMLElement;

        assert.strictEqual(btn.disabled, false);
        assert.strictEqual(btn.getAttribute('aria-pressed'), 'false');
        assert.strictEqual(label.textContent, 'Watch');
        assert.strictEqual(count.hidden, false);
        assert.strictEqual(count.textContent, '3 watching');
        assert.deepStrictEqual(events, [{ slug: 'acme', watching: false, count: 3 }]);

        btn.click();
        await flushMicrotasks();

        assert.strictEqual(calls.length, 2);
        assert.strictEqual(calls[1].method, 'PUT');
        assert.strictEqual(calls[1].body?.watching, true);
        const alerts = calls[1].body?.alerts as Record<string, boolean> | undefined;
        assert.strictEqual(alerts?.reviews, true);
        assert.strictEqual(alerts?.score, false);

        assert.strictEqual(btn.classList.contains('is-watching'), true);
        assert.strictEqual(btn.getAttribute('aria-pressed'), 'true');
        assert.strictEqual(label.textContent, 'Watching');
        assert.strictEqual(count.textContent, '4 watching');
        assert.strictEqual(note.textContent, 'Saved to your watchlist.');
        assert.strictEqual(events.length, 2);
    });

    it('handles missing crypto, initial unavailable state, and write failure without optimistic flip', async () => {
        env = setupDom({ html: watchHtml('no-crypto') });
        await initWatchButtons({ apiBase: 'https://api.example.com', ensureKey: () => null });

        const btn = document.querySelector('[data-watch-btn]') as HTMLButtonElement;
        const note = document.querySelector('[data-watch-note]') as HTMLElement;
        assert.strictEqual(btn.disabled, true);
        assert.strictEqual(note.textContent, 'This browser cannot save a watch.');

        // Unavailable initial load
        const wrap2 = document.createElement('div');
        wrap2.innerHTML = watchHtml('down-site');
        document.body.appendChild(wrap2);

        await initWatchButtons({
            apiBase: 'https://api.example.com',
            fetchImpl: (async () => jsonResponse({ error: 'down' }, 503)) as unknown as typeof fetch,
        });
        const btn2 = wrap2.querySelector('[data-watch-btn]') as HTMLButtonElement;
        const note2 = wrap2.querySelector('[data-watch-note]') as HTMLElement;
        assert.strictEqual(btn2.disabled, true);
        assert.strictEqual(note2.textContent, 'Watchers could not be loaded just now. Reload the page to try again.');

        // Write failure does not flip watching state
        const wrap3 = document.createElement('div');
        wrap3.innerHTML = watchHtml('write-fail');
        document.body.appendChild(wrap3);

        await initWatchButtons({
            apiBase: 'https://api.example.com',
            fetchImpl: (async (_u: RequestInfo | URL, init?: RequestInit) => {
                if ((init?.method ?? 'GET') === 'GET') {
                    return jsonResponse({
                        ok: true,
                        count: 1,
                        watching: false,
                        alerts: { reviews: true, score: true, verification: true, digest: false },
                    });
                }
                return jsonResponse({ error: 'db down' }, 503);
            }) as unknown as typeof fetch,
        });

        const btn3 = wrap3.querySelector('[data-watch-btn]') as HTMLButtonElement;
        const note3 = wrap3.querySelector('[data-watch-note]') as HTMLElement;
        btn3.click();
        await flushMicrotasks();

        assert.strictEqual(btn3.classList.contains('is-watching'), false, 'never flips optimistically on failure');
        assert.strictEqual(btn3.getAttribute('aria-pressed'), 'false');
        assert.strictEqual(note3.textContent, 'The watchlist is unavailable just now. Try again in a moment.');
    });

    it('is idempotent across astro:page-load events', async () => {
        env = setupDom({ html: watchHtml('nav-site') });
        let getCalls = 0;
        env.stubFetch((async () => {
            getCalls += 1;
            return jsonResponse({
                ok: true,
                count: 2,
                watching: false,
                alerts: { reviews: true, score: true, verification: true, digest: false },
            });
        }) as unknown as typeof fetch);

        bootWatchButtons();
        await flushMicrotasks();
        assert.strictEqual(getCalls, 1);

        env.dispatchPageLoad();
        await flushMicrotasks();
        assert.strictEqual(getCalls, 1, 'already-wired watch button is not re-fetched on astro:page-load');
    });
});
