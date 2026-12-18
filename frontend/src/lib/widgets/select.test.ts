import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, type DomTestEnv } from './dom-test-helper';
import { bootSelects, initSelects } from './select';

function selectHtml(id = 'sort'): string {
    return `
        <div class="wk-select" id="${id}" data-select data-name="${id}" data-value="alpha">
            <button type="button" id="${id}-btn" aria-haspopup="listbox" aria-expanded="false" data-select-btn>
                <span data-select-value>Alpha</span>
            </button>
            <ul id="${id}-list" role="listbox" hidden data-select-list>
                <li role="option" data-select-option data-value="alpha" data-label="Alpha" aria-selected="true" tabindex="-1">Alpha</li>
                <li role="option" data-select-option data-value="beta" data-label="Beta" aria-disabled="true" aria-selected="false" tabindex="-1">Beta</li>
                <li role="option" data-select-option data-value="gamma" data-label="Gamma" aria-selected="false" tabindex="-1">Gamma</li>
                <li role="option" data-select-option data-value="delta" data-label="Delta" aria-selected="false" tabindex="-1">Delta</li>
            </ul>
        </div>
    `;
}

describe('Select controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('opens/closes, navigates options skipping disabled items, selects via click/Enter, and dispatches wk-select-change', () => {
        env = setupDom({ html: selectHtml('sort'), reducedMotion: true });
        const raf = env.installRafQueue();
        initSelects();

        const root = document.getElementById('sort') as HTMLElement;
        const btn = root.querySelector('[data-select-btn]') as HTMLButtonElement;
        const list = root.querySelector('[data-select-list]') as HTMLElement;
        const valueSlot = root.querySelector('[data-select-value]') as HTMLElement;
        const options = [...root.querySelectorAll('[data-select-option]')] as HTMLElement[];

        const changes: Array<{ name: string; value: string }> = [];
        root.addEventListener('wk-select-change', (e) => {
            changes.push((e as CustomEvent<{ name: string; value: string }>).detail);
        });

        btn.click();
        raf.flushAll();
        assert.strictEqual(root.classList.contains('open'), true);
        assert.strictEqual(list.hasAttribute('hidden'), false);
        assert.strictEqual(btn.getAttribute('aria-expanded'), 'true');
        assert.strictEqual(document.activeElement, options[0]);

        // ArrowDown from Alpha skips disabled Beta and focuses Gamma
        options[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        assert.strictEqual(document.activeElement, options[2]);

        // End focuses Delta
        options[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        assert.strictEqual(document.activeElement, options[3]);

        // Enter selects Delta
        options[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        assert.strictEqual(root.getAttribute('data-value'), 'delta');
        assert.strictEqual(valueSlot.textContent, 'Delta');
        assert.strictEqual(options[3].getAttribute('aria-selected'), 'true');
        assert.strictEqual(options[0].getAttribute('aria-selected'), 'false');
        assert.strictEqual(root.classList.contains('open'), false);
        assert.strictEqual(list.hasAttribute('hidden'), true);
        assert.strictEqual(document.activeElement, btn);
        assert.deepStrictEqual(changes, [{ name: 'sort', value: 'delta' }]);

        // Clicking disabled Beta is a no-op
        btn.click();
        raf.flushAll();
        options[1].click();
        assert.strictEqual(root.getAttribute('data-value'), 'delta');
        assert.strictEqual(changes.length, 1);
    });

    it('supports type-ahead prefix search, dynamically added options, and outside click/Escape close', () => {
        env = setupDom({ html: selectHtml('filter'), reducedMotion: true });
        const raf = env.installRafQueue();
        initSelects();

        const root = document.getElementById('filter') as HTMLElement;
        const btn = root.querySelector('[data-select-btn]') as HTMLButtonElement;
        const list = root.querySelector('[data-select-list]') as HTMLElement;
        const options = [...root.querySelectorAll('[data-select-option]')] as HTMLElement[];

        // Type-ahead 'g' opens select and focuses Gamma
        btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true }));
        raf.flushAll();
        assert.strictEqual(root.classList.contains('open'), true);
        assert.strictEqual(document.activeElement, options[2]);

        // Escape on option closes and returns focus to button
        options[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.strictEqual(root.classList.contains('open'), false);
        assert.strictEqual(document.activeElement, btn);

        // Dynamically added option works via event delegation
        const dynamicOpt = document.createElement('li');
        dynamicOpt.setAttribute('role', 'option');
        dynamicOpt.setAttribute('data-select-option', '');
        dynamicOpt.setAttribute('data-value', 'zeta');
        dynamicOpt.setAttribute('data-label', 'Zeta');
        dynamicOpt.tabIndex = -1;
        dynamicOpt.textContent = 'Zeta';
        list.appendChild(dynamicOpt);

        btn.click();
        raf.flushAll();
        dynamicOpt.click();
        assert.strictEqual(root.getAttribute('data-value'), 'zeta');

        // Outside click closes open select
        btn.click();
        raf.flushAll();
        assert.strictEqual(root.classList.contains('open'), true);
        document.body.click();
        assert.strictEqual(root.classList.contains('open'), false);
    });

    it('guards document listeners across astro:page-load navigations', () => {
        env = setupDom({ html: selectHtml('nav-select'), reducedMotion: true });

        let docClickAdds = 0;
        const origAdd = document.addEventListener.bind(document);
        document.addEventListener = ((
            type: string,
            listener: EventListenerOrEventListenerObject,
            options?: boolean | AddEventListenerOptions,
        ) => {
            if (type === 'click') docClickAdds += 1;
            return origAdd(type, listener, options);
        }) as typeof document.addEventListener;

        bootSelects();
        env.dispatchPageLoad();
        env.dispatchPageLoad();

        assert.strictEqual(docClickAdds, 1);
        assert.strictEqual(document.documentElement.getAttribute('data-wk-select-doc'), 'true');
    });
});
