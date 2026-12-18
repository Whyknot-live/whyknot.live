import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, type DomTestEnv } from './dom-test-helper';
import { bootToasts, initToasts } from './toast';

describe('Toast controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('renders toast messages with tone, caps stack at 3, and auto-dismisses', () => {
        env = setupDom({
            html: `<div class="toast-stack" data-toasts aria-live="polite" aria-atomic="false"></div>`,
        });

        const scheduled: Array<{ fn: () => void; ms: number }> = [];
        env.window.setTimeout = ((fn: () => void, ms?: number) => {
            scheduled.push({ fn, ms: ms ?? 0 });
            return scheduled.length;
        }) as unknown as typeof window.setTimeout;

        initToasts();
        assert.ok(window.WhyKnotToast, 'WhyKnotToast API should be installed');

        window.WhyKnotToast.show('First', 'success');
        window.WhyKnotToast.show('Second', 'info');
        window.WhyKnotToast.show('Third');
        window.WhyKnotToast.show('Fourth', 'danger');

        const host = document.querySelector('[data-toasts]') as HTMLElement;
        assert.strictEqual(host.children.length, 3, 'stack caps visible toasts at 3');
        assert.deepStrictEqual(
            [...host.children].map((el) => el.textContent),
            ['Second', 'Third', 'Fourth'],
        );
        assert.strictEqual((host.children[0] as HTMLElement).dataset.tone, 'info');
        assert.strictEqual((host.children[1] as HTMLElement).dataset.tone, undefined);
        assert.strictEqual((host.children[2] as HTMLElement).dataset.tone, 'danger');

        assert.strictEqual(scheduled[3].ms, 4200);
        scheduled[3].fn();
        assert.strictEqual(host.children.length, 2, 'auto-dismiss removes the expired toast');
    });

    it('wires new [data-toast] triggers added after astro:page-load without duplicating existing ones', () => {
        env = setupDom({
            html: `
                <div class="toast-stack" data-toasts aria-live="polite" aria-atomic="false"></div>
                <button id="first" data-toast="Initial message" data-toast-tone="success">First</button>
            `,
        });

        bootToasts();
        const apiBefore = window.WhyKnotToast;
        assert.ok(apiBefore, 'WhyKnotToast initializes on boot');

        // Simulate client navigation inserting a brand-new trigger
        const second = document.createElement('button');
        second.id = 'second';
        second.setAttribute('data-toast', 'Navigated message');
        second.setAttribute('data-toast-tone', 'info');
        document.body.appendChild(second);

        env.dispatchPageLoad();

        assert.strictEqual(window.WhyKnotToast, apiBefore, 'WhyKnotToast singleton is preserved across page loads');
        assert.strictEqual(second.getAttribute('data-wired'), 'true', 'new trigger must be wired on astro:page-load');

        second.click();
        const host = document.querySelector('[data-toasts]') as HTMLElement;
        assert.strictEqual(host.children.length, 1, 'clicking navigated trigger shows a toast');
        assert.strictEqual(host.children[0].textContent, 'Navigated message');
        assert.strictEqual((host.children[0] as HTMLElement).dataset.tone, 'info');

        // Clicking the original trigger must fire once, not twice
        const first = document.getElementById('first') as HTMLButtonElement;
        first.click();
        assert.strictEqual(host.children.length, 2, 'existing trigger does not double-fire after astro:page-load');
        assert.strictEqual(host.children[1].textContent, 'Initial message');
    });
});
