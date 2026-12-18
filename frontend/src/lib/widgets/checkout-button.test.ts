import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { flushMicrotasks, setupDom, type DomTestEnv } from './dom-test-helper';
import { bootCheckoutButtons, initCheckoutButtons } from './checkout-button';

function checkoutHtml(plan: 'verified' | 'pro' | 'team', suffix: string, email = ''): string {
    const btnId = `rzp-btn-${plan}-${suffix}`;
    const modalId = `rzp-modal-${plan}-${suffix}`;
    const emailId = `rzp-email-${plan}-${suffix}`;
    return `
        <main><p>Main content</p></main>
        <button class="btn" id="${btnId}" data-plan="${plan}" type="button">Pay now</button>
        <div class="wk-modal-root" data-modal-root hidden>
            <div class="wk-modal-overlay" data-modal-overlay aria-hidden="true"></div>
            <div class="wk-modal" role="dialog" aria-modal="true" id="${modalId}" data-modal tabindex="-1">
                <button type="button" class="modal-x" data-modal-close aria-label="Close dialog">X</button>
                <form id="${modalId}-form">
                    <input type="email" id="${emailId}" name="email" value="${email}" />
                    <div id="${modalId}-error" class="field-error" role="alert" style="display: none;"></div>
                    <button type="button" data-dialog-cancel>Cancel</button>
                    <button type="submit" id="${modalId}-submit">Proceed</button>
                </form>
            </div>
        </div>
        <footer class="site-footer">Footer</footer>
    `;
}

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    });
}

describe('CheckoutButton controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('opens fallback modal with scroll lock and inert background when email is missing, validates input, and closes on Escape', () => {
        env = setupDom({
            html: checkoutHtml('verified', 'abc'),
            reducedMotion: true,
        });
        initCheckoutButtons();

        const btn = document.getElementById('rzp-btn-verified-abc') as HTMLButtonElement;
        const root = document.querySelector('[data-modal-root]') as HTMLElement;
        const main = document.querySelector('main') as HTMLElement;
        const footer = document.querySelector('footer.site-footer') as HTMLElement;
        const form = document.getElementById('rzp-modal-verified-abc-form') as HTMLFormElement;
        const errorDiv = document.getElementById('rzp-modal-verified-abc-error') as HTMLElement;
        const emailInput = document.getElementById('rzp-email-verified-abc') as HTMLInputElement;

        btn.click();
        assert.strictEqual(root.hidden, false);
        assert.strictEqual(root.getAttribute('data-modal-state'), 'open');
        assert.strictEqual(root.classList.contains('open'), true);
        assert.strictEqual(document.documentElement.getAttribute('data-wk-locks'), '1');
        assert.strictEqual(document.documentElement.style.overflow, 'hidden');
        assert.strictEqual(main.hasAttribute('inert'), true);
        assert.strictEqual(footer.hasAttribute('inert'), true);
        assert.strictEqual(document.activeElement, emailInput);

        // Invalid email shows validation error without calling fetch
        emailInput.value = 'not-an-email';
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        assert.strictEqual(errorDiv.textContent, 'Please provide a valid receipt email.');
        assert.strictEqual(errorDiv.style.display, 'block');

        // Escape closes modal, unlocks scroll, removes inert, restores focus to button
        root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.strictEqual(root.hidden, true);
        assert.strictEqual(root.hasAttribute('data-modal-state'), false);
        assert.strictEqual(document.documentElement.hasAttribute('data-wk-locks'), false);
        assert.strictEqual(document.documentElement.style.overflow, '');
        assert.strictEqual(main.hasAttribute('inert'), false);
        assert.strictEqual(footer.hasAttribute('inert'), false);
        assert.strictEqual(document.activeElement, btn);
    });

    it('delegates modal open/close to window.WhyKnotModal when present', () => {
        env = setupDom({
            html: checkoutHtml('verified', 'shared'),
        });
        const calls: string[] = [];
        window.WhyKnotModal = {
            open: (panelId) => calls.push(`open:${panelId}`),
            close: (panelId) => calls.push(`close:${panelId}`),
        };
        initCheckoutButtons();

        const btn = document.getElementById('rzp-btn-verified-shared') as HTMLButtonElement;
        btn.click();
        assert.deepStrictEqual(calls, ['open:rzp-modal-verified-shared']);
    });

    it('runs verified order checkout with prefilled email, verifies payment, and handles ondismiss', async () => {
        env = setupDom({
            html: checkoutHtml('verified', 'prefill', 'maker@example.com'),
            reducedMotion: true,
        });

        const fetchCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
        env.stubFetch((async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = String(input);
            const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
            fetchCalls.push({ url, body });
            if (url.endsWith('/api/payments/create-order')) {
                return jsonResponse({ keyId: 'rzp_test_1', amount: 49900, currency: 'INR', orderId: 'order_123' });
            }
            if (url.endsWith('/api/payments/verify')) {
                return jsonResponse({ ok: true });
            }
            return jsonResponse({ error: 'unexpected' }, 404);
        }) as unknown as typeof fetch);

        let rzpOptions: Record<string, unknown> | null = null;
        let rzpOpened = false;
        window.Razorpay = class FakeRazorpay {
            constructor(opts: Record<string, unknown>) {
                rzpOptions = opts;
            }
            open() {
                rzpOpened = true;
            }
        };

        const navigated: string[] = [];
        initCheckoutButtons({ navigate: (url) => navigated.push(url) });

        const btn = document.getElementById('rzp-btn-verified-prefill') as HTMLButtonElement;
        btn.click();
        await flushMicrotasks();

        assert.strictEqual(rzpOpened, true);
        assert.strictEqual(fetchCalls.length, 1);
        assert.ok(fetchCalls[0].url.endsWith('/api/payments/create-order'));
        assert.deepStrictEqual(fetchCalls[0].body, { email: 'maker@example.com', plan: 'verified' });
        assert.strictEqual(btn.disabled, true);
        assert.strictEqual(btn.textContent, 'Initializing checkout…');

        // Simulate user dismissing Razorpay modal
        const modalCfg = (rzpOptions as unknown as { modal: { ondismiss: () => void } }).modal;
        modalCfg.ondismiss();
        assert.strictEqual(btn.disabled, false);
        assert.strictEqual(btn.textContent, 'Pay now');

        // Simulate successful payment handler callback
        const handler = (rzpOptions as unknown as { handler: (resp: Record<string, string>) => Promise<void> }).handler;
        await handler({
            razorpay_order_id: 'order_123',
            razorpay_payment_id: 'pay_456',
            razorpay_signature: 'sig_789',
        });
        assert.strictEqual(fetchCalls.length, 2);
        assert.ok(fetchCalls[1].url.endsWith('/api/payments/verify'));
        assert.deepStrictEqual(navigated, ['/payment/success?plan=verified']);
    });

    it('handles subscription checkout errors with toast and button restoration', async () => {
        env = setupDom({
            html: checkoutHtml('pro', 'sub', 'pro@example.com'),
            reducedMotion: true,
        });

        const toasts: Array<{ message: string; tone?: string }> = [];
        window.WhyKnotToast = {
            show: (message, tone) => toasts.push({ message, tone }),
        };
        window.Razorpay = class FakeRazorpay {
            open() {}
        };

        env.stubFetch((async () =>
            jsonResponse({ error: 'subscription_plan_not_configured' }, 400)) as unknown as typeof fetch);

        initCheckoutButtons();

        const btn = document.getElementById('rzp-btn-pro-sub') as HTMLButtonElement;
        const errorDiv = document.getElementById('rzp-modal-pro-sub-error') as HTMLElement;
        btn.click();
        await flushMicrotasks();

        assert.strictEqual(btn.disabled, false);
        assert.strictEqual(btn.textContent, 'Pay now');
        assert.strictEqual(errorDiv.textContent, 'Subscriptions open soon. Join the loop for priority access.');
        assert.strictEqual(errorDiv.style.display, 'block');
        assert.deepStrictEqual(toasts, [
            { message: 'Subscriptions open soon. Join the loop for priority access.', tone: 'danger' },
        ]);
    });

    it('wires newly rendered checkout buttons on astro:page-load idempotently', () => {
        env = setupDom({
            html: checkoutHtml('verified', 'one'),
            reducedMotion: true,
        });
        bootCheckoutButtons();

        const firstBtn = document.getElementById('rzp-btn-verified-one') as HTMLButtonElement;
        assert.strictEqual(firstBtn.getAttribute('data-rzp-bound'), 'true');

        // Append a second checkout widget after navigation
        const wrap = document.createElement('div');
        wrap.innerHTML = checkoutHtml('team', 'two');
        document.body.appendChild(wrap);

        env.dispatchPageLoad();

        const secondBtn = document.getElementById('rzp-btn-team-two') as HTMLButtonElement;
        assert.strictEqual(secondBtn.getAttribute('data-rzp-bound'), 'true');

        // Clicking second button opens its modal
        secondBtn.click();
        const secondModal = document.getElementById('rzp-modal-team-two')?.closest('[data-modal-root]') as HTMLElement;
        assert.strictEqual(secondModal.getAttribute('data-modal-state'), 'open');
    });

    it('recovers gracefully when /api/payments/verify throws a network error and restores both buttons', async () => {
        env = setupDom({
            html: checkoutHtml('verified', 'neterr', 'maker@example.com'),
            reducedMotion: true,
        });

        const toasts: Array<{ message: string; tone?: string }> = [];
        window.WhyKnotToast = {
            show: (message, tone) => toasts.push({ message, tone }),
        };

        env.stubFetch((async (input: RequestInfo | URL) => {
            const url = String(input);
            if (url.endsWith('/api/payments/create-order')) {
                return jsonResponse({ keyId: 'rzp_test_1', amount: 49900, currency: 'INR', orderId: 'order_err' });
            }
            if (url.endsWith('/api/payments/verify')) {
                throw new Error('network down');
            }
            return jsonResponse({ error: 'unexpected' }, 404);
        }) as unknown as typeof fetch);

        let rzpOptions: Record<string, unknown> | null = null;
        window.Razorpay = class FakeRazorpay {
            constructor(opts: Record<string, unknown>) {
                rzpOptions = opts;
            }
            open() {}
        };

        const origErr = console.error;
        console.error = () => {};
        try {
            initCheckoutButtons();
            const btn = document.getElementById('rzp-btn-verified-neterr') as HTMLButtonElement;
            const modalSubmitBtn = document.getElementById('rzp-modal-verified-neterr-submit') as HTMLButtonElement;
            const errorDiv = document.getElementById('rzp-modal-verified-neterr-error') as HTMLElement;
            const root = document.querySelector('[data-modal-root]') as HTMLElement;

            btn.click();
            await flushMicrotasks();

            assert.strictEqual(btn.disabled, true);
            assert.strictEqual(modalSubmitBtn.disabled, true);

            const handler = (rzpOptions as unknown as { handler: (resp: Record<string, string>) => Promise<void> }).handler;
            await handler({
                razorpay_order_id: 'order_err',
                razorpay_payment_id: 'pay_err',
                razorpay_signature: 'sig_err',
            });

            assert.strictEqual(btn.disabled, false);
            assert.strictEqual(modalSubmitBtn.disabled, false);
            assert.strictEqual(root.getAttribute('data-modal-state'), 'open');
            assert.strictEqual(errorDiv.style.display, 'block');
            assert.ok(errorDiv.textContent?.includes('Payment verification could not reach the server'));
            assert.strictEqual(toasts.length, 1);
            assert.strictEqual(toasts[0].tone, 'danger');
        } finally {
            console.error = origErr;
        }
    });
});
