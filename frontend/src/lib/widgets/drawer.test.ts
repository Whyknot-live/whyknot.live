import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, type DomTestEnv } from './dom-test-helper';
import { bootDrawers, initDrawers } from './drawer';

function drawerHtml(id = 'filters'): string {
    return `
        <button type="button" id="open-${id}" data-drawer-open="${id}">Open</button>
        <aside class="drawer" id="${id}" role="dialog" aria-modal="true" aria-hidden="true" inert data-drawer tabindex="-1">
            <button type="button" id="close-${id}" data-drawer-close>Close</button>
            <input type="text" id="input-${id}" />
            <button type="button" id="apply-${id}">Apply</button>
        </aside>
    `;
}

describe('Drawer controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('opens drawer with ARIA/inert/scroll-lock updates, traps Tab focus, and restores focus on close', () => {
        env = setupDom({ html: drawerHtml('filters') });
        initDrawers();

        const openBtn = document.getElementById('open-filters') as HTMLButtonElement;
        const drawer = document.getElementById('filters') as HTMLElement;
        const closeBtn = document.getElementById('close-filters') as HTMLButtonElement;
        const input = document.getElementById('input-filters') as HTMLInputElement;
        const applyBtn = document.getElementById('apply-filters') as HTMLButtonElement;

        // happy-dom returns empty getClientRects by default; stub visible rects for focus-trap test
        const fakeRects = [{ width: 10, height: 10 }] as unknown as DOMRectList;
        for (const el of [closeBtn, input, applyBtn]) {
            el.getClientRects = () => fakeRects;
        }

        openBtn.click();
        assert.strictEqual(drawer.getAttribute('data-drawer-state'), 'open');
        assert.strictEqual(drawer.classList.contains('open'), true);
        assert.strictEqual(drawer.getAttribute('aria-hidden'), 'false');
        assert.strictEqual(drawer.hasAttribute('inert'), false);
        assert.strictEqual(document.documentElement.getAttribute('data-wk-locks'), '1');
        assert.strictEqual(document.documentElement.style.overflow, 'hidden');
        assert.strictEqual(document.activeElement, closeBtn);

        // Shift+Tab from first wraps to last
        drawer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
        assert.strictEqual(document.activeElement, applyBtn);

        // Tab from last wraps to first
        drawer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
        assert.strictEqual(document.activeElement, closeBtn);

        // Escape closes drawer, releases scroll lock, sets inert, returns focus to trigger
        drawer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.strictEqual(drawer.hasAttribute('data-drawer-state'), false);
        assert.strictEqual(drawer.classList.contains('open'), false);
        assert.strictEqual(drawer.getAttribute('aria-hidden'), 'true');
        assert.strictEqual(drawer.hasAttribute('inert'), true);
        assert.strictEqual(document.documentElement.hasAttribute('data-wk-locks'), false);
        assert.strictEqual(document.documentElement.style.overflow, '');
        assert.strictEqual(document.activeElement, openBtn);

        // Re-open and close via close button
        openBtn.click();
        assert.strictEqual(drawer.classList.contains('open'), true);
        closeBtn.click();
        assert.strictEqual(drawer.classList.contains('open'), false);
    });

    it('wires new drawers on astro:page-load idempotently', () => {
        env = setupDom({ html: drawerHtml('d1') });
        bootDrawers();

        const wrap = document.createElement('div');
        wrap.innerHTML = drawerHtml('d2');
        document.body.appendChild(wrap);
        env.dispatchPageLoad();

        const open2 = document.getElementById('open-d2') as HTMLButtonElement;
        const d2 = document.getElementById('d2') as HTMLElement;
        open2.click();
        assert.strictEqual(d2.getAttribute('data-drawer-state'), 'open');
        assert.strictEqual(document.documentElement.getAttribute('data-wk-locks'), '1');
    });
});
