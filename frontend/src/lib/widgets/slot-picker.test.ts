import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { flushMicrotasks, setupDom, type DomTestEnv } from './dom-test-helper';
import { bootSlotPickers, initSlotPickers } from './slot-picker';

function slotPickerHtml(days = 7, inputName = 'launchDate'): string {
    return `
        <div class="slot-picker" data-slot-picker data-days="${days}" data-input-name="${inputName}">
            <p class="form-note" data-slot-status>Scanning launch queue availability…</p>
            <div class="slot-options-grid" data-slot-options role="radiogroup" aria-label="Available launch dates"></div>
        </div>
    `;
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

describe('SlotPicker controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('disables full dates, selects first open date, supports click and arrow/Home/End keys, and dispatches wk-radio-change', async () => {
        env = setupDom({ html: slotPickerHtml(7, 'launchDate') });

        const requestedUrls: string[] = [];
        env.stubFetch((async (input: RequestInfo | URL) => {
            requestedUrls.push(String(input));
            return jsonResponse([
                { date: '2026-12-16', capacity: 5, available: 0 },
                { date: '2026-12-17', capacity: 5, available: 2 },
                { date: '2026-12-18', capacity: 5, available: 0 },
                { date: '2026-12-19', capacity: 5, available: 4 },
            ]);
        }) as unknown as typeof fetch);

        await initSlotPickers();

        assert.strictEqual(requestedUrls.length, 1);
        assert.ok(requestedUrls[0].endsWith('/api/slots/availability?days=7'));

        const root = document.querySelector('[data-slot-picker]') as HTMLElement;
        const status = root.querySelector('[data-slot-status]') as HTMLElement;
        const cards = [...root.querySelectorAll('button.slot-option-card')] as HTMLButtonElement[];

        assert.strictEqual(cards.length, 4);
        assert.strictEqual(cards[0].disabled, true);
        assert.strictEqual(cards[0].getAttribute('aria-disabled'), 'true');
        assert.strictEqual(cards[1].getAttribute('aria-checked'), 'true');
        assert.strictEqual(cards[1].tabIndex, 0);
        assert.strictEqual(root.dataset.value, '2026-12-17');
        assert.strictEqual(status.textContent, 'Available launch dates: pick your deployment day.');

        const events: Array<{ name: string; value: string }> = [];
        root.addEventListener('wk-radio-change', (e) => {
            events.push((e as CustomEvent<{ name: string; value: string }>).detail);
        });

        // Re-clicking already selected card is a no-op
        cards[1].click();
        assert.strictEqual(events.length, 0);

        // Clicking open card selects it and emits event
        cards[3].click();
        assert.strictEqual(cards[3].getAttribute('aria-checked'), 'true');
        assert.strictEqual(cards[1].getAttribute('aria-checked'), 'false');
        assert.strictEqual(root.dataset.value, '2026-12-19');
        assert.deepStrictEqual(events, [{ name: 'launchDate', value: '2026-12-19' }]);

        // ArrowRight wraps past disabled cards back to cards[1]
        cards[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        assert.strictEqual(cards[1].getAttribute('aria-checked'), 'true');
        assert.strictEqual(document.activeElement, cards[1]);
        assert.strictEqual(root.dataset.value, '2026-12-17');

        // End jumps to last enabled card (cards[3])
        cards[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        assert.strictEqual(cards[3].getAttribute('aria-checked'), 'true');
        assert.strictEqual(document.activeElement, cards[3]);

        // Home jumps to first enabled card (cards[1])
        cards[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        assert.strictEqual(cards[1].getAttribute('aria-checked'), 'true');
        assert.strictEqual(document.activeElement, cards[1]);
    });

    it('shows capacity message when every date is full and offline message on fetch error', async () => {
        env = setupDom({ html: slotPickerHtml() });
        env.stubFetch((async () =>
            jsonResponse([
                { date: '2026-12-16', capacity: 5, available: 0 },
                { date: '2026-12-17', capacity: 5, available: 0 },
            ])) as unknown as typeof fetch);

        await initSlotPickers();
        const status = document.querySelector('[data-slot-status]') as HTMLElement;
        assert.strictEqual(status.textContent, 'Current queue is at capacity. Select skip-the-queue below.');

        // New picker on offline API
        const origErr = console.error;
        console.error = () => {};
        try {
            const offlineWrap = document.createElement('div');
            offlineWrap.innerHTML = slotPickerHtml();
            document.body.appendChild(offlineWrap);

            env.stubFetch((async () => jsonResponse({ error: 'down' }, 503)) as unknown as typeof fetch);
            await initSlotPickers();

            const statuses = document.querySelectorAll('[data-slot-status]');
            assert.strictEqual(
                statuses[1].textContent,
                'Queue schedule is temporarily offline. Please retry shortly.'
            );
        } finally {
            console.error = origErr;
        }
    });

    it('hydrates new slot pickers on astro:page-load without re-fetching already wired instances', async () => {
        env = setupDom({ html: slotPickerHtml() });

        let fetchCount = 0;
        env.stubFetch((async () => {
            fetchCount += 1;
            return jsonResponse([{ date: '2026-12-20', capacity: 5, available: 3 }]);
        }) as unknown as typeof fetch);

        bootSlotPickers();
        await flushMicrotasks();
        assert.strictEqual(fetchCount, 1);

        // Dispatch page-load with no new pickers -> no duplicate fetch
        env.dispatchPageLoad();
        await flushMicrotasks();
        assert.strictEqual(fetchCount, 1);

        // Add a second picker and dispatch page-load -> fetches once for the new picker
        const second = document.createElement('div');
        second.innerHTML = slotPickerHtml(10, 'secondDate');
        document.body.appendChild(second);

        env.dispatchPageLoad();
        await flushMicrotasks();
        assert.strictEqual(fetchCount, 2);
        assert.strictEqual(second.querySelector('[data-slot-picker]')?.getAttribute('data-wired'), 'true');
    });

    it('renders semantic error banner with Retry button and handles empty array [] cleanly when [data-slot-state] is present', async () => {
        env = setupDom({
            html: `
                <div class="slot-picker" data-slot-picker data-days="14" data-input-name="slotDate">
                    <div data-slot-state></div>
                    <p class="form-note" data-slot-status hidden></p>
                    <div class="slot-options-grid" data-slot-options role="radiogroup" aria-label="Available launch dates"></div>
                </div>
            `,
        });

        let attempt = 0;
        env.stubFetch((async () => {
            attempt += 1;
            if (attempt === 1) return jsonResponse({ error: 'down' }, 503);
            return jsonResponse([]);
        }) as unknown as typeof fetch);

        const origErr = console.error;
        console.error = () => {};
        try {
            await initSlotPickers();
            const stateEl = document.querySelector('[data-slot-state]') as HTMLElement;
            assert.strictEqual(stateEl.getAttribute('role'), 'alert');
            const retryBtn = stateEl.querySelector('.form-alert-retry') as HTMLButtonElement | null;
            assert.ok(retryBtn, 'expected Retry button inside error banner');

            retryBtn.click();
            await flushMicrotasks();

            assert.strictEqual(attempt, 2);
            assert.strictEqual(stateEl.getAttribute('role'), 'status');
            assert.strictEqual(stateEl.getAttribute('data-state'), 'empty');
            assert.ok(stateEl.textContent?.includes('No free launch days remain in this window.'));
        } finally {
            console.error = origErr;
        }
    });
});
