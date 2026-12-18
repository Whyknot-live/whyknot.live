import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, type DomTestEnv } from './dom-test-helper';
import { bootDropdowns, initDropdowns } from './dropdown';

function dropdownHtml(id: string): string {
    return `
        <div class="dropdown" id="${id}" data-dropdown>
            <button type="button" class="btn btn-ghost" aria-expanded="false" aria-haspopup="menu" data-dropdown-button>
                Menu
            </button>
            <ul class="dropdown-menu" role="menu" data-dropdown-menu>
                <li role="none"><a role="menuitem" href="#one">One</a></li>
                <li role="none"><a role="menuitem" href="#two">Two</a></li>
                <li role="none"><a role="menuitem" href="#three">Three</a></li>
            </ul>
        </div>
    `;
}

describe('Dropdown controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('toggles open/close, updates aria-expanded, and closes sibling dropdowns', () => {
        env = setupDom({
            html: `${dropdownHtml('dd-1')}${dropdownHtml('dd-2')}`,
        });
        initDropdowns();

        const dd1 = document.getElementById('dd-1') as HTMLElement;
        const btn1 = dd1.querySelector('[data-dropdown-button]') as HTMLButtonElement;
        const dd2 = document.getElementById('dd-2') as HTMLElement;
        const btn2 = dd2.querySelector('[data-dropdown-button]') as HTMLButtonElement;

        btn1.click();
        assert.strictEqual(dd1.classList.contains('open'), true);
        assert.strictEqual(btn1.getAttribute('aria-expanded'), 'true');
        assert.strictEqual(document.activeElement, dd1.querySelector('a[href="#one"]'));

        btn2.click();
        assert.strictEqual(dd1.classList.contains('open'), false, 'opening second closes first');
        assert.strictEqual(btn1.getAttribute('aria-expanded'), 'false');
        assert.strictEqual(dd2.classList.contains('open'), true);
        assert.strictEqual(btn2.getAttribute('aria-expanded'), 'true');

        // Outside click closes open dropdown
        document.body.click();
        assert.strictEqual(dd2.classList.contains('open'), false);
        assert.strictEqual(btn2.getAttribute('aria-expanded'), 'false');
    });

    it('supports keyboard navigation, Home/End, Escape focus return, Tab, link click, and focusout', () => {
        env = setupDom({
            html: `${dropdownHtml('dd-kb')}<button id="outside" type="button">Outside</button>`,
        });
        initDropdowns();

        const root = document.getElementById('dd-kb') as HTMLElement;
        const btn = root.querySelector('[data-dropdown-button]') as HTMLButtonElement;
        const links = [...root.querySelectorAll('[data-dropdown-menu] a')] as HTMLAnchorElement[];

        btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        assert.strictEqual(root.classList.contains('open'), true);
        assert.strictEqual(document.activeElement, links[0]);

        root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        assert.strictEqual(document.activeElement, links[1]);

        root.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        assert.strictEqual(document.activeElement, links[2]);

        root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        assert.strictEqual(document.activeElement, links[0]);

        root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        assert.strictEqual(document.activeElement, links[2], 'ArrowUp wraps to last item');

        root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.strictEqual(root.classList.contains('open'), false);
        assert.strictEqual(document.activeElement, btn, 'Escape returns focus to trigger button');

        // Open again and close on link click
        btn.click();
        assert.strictEqual(root.classList.contains('open'), true);
        links[1].click();
        assert.strictEqual(root.classList.contains('open'), false);

        // Open again and close on focusout to outside element
        btn.click();
        assert.strictEqual(root.classList.contains('open'), true);
        const outside = document.getElementById('outside') as HTMLButtonElement;
        root.dispatchEvent(new FocusEvent('focusout', { relatedTarget: outside, bubbles: true }));
        assert.strictEqual(root.classList.contains('open'), false);
    });

    it('attaches document click and Escape listeners only once across astro:page-load navigations', () => {
        env = setupDom({
            html: dropdownHtml('dd-nav'),
        });

        let docClickAdds = 0;
        let docKeydownAdds = 0;
        const origAdd = document.addEventListener.bind(document);
        document.addEventListener = ((
            type: string,
            listener: EventListenerOrEventListenerObject,
            options?: boolean | AddEventListenerOptions,
        ) => {
            if (type === 'click') docClickAdds += 1;
            if (type === 'keydown') docKeydownAdds += 1;
            return origAdd(type, listener, options);
        }) as typeof document.addEventListener;

        bootDropdowns();
        env.dispatchPageLoad();
        env.dispatchPageLoad();

        assert.strictEqual(docClickAdds, 1, 'document click listener must be registered exactly once');
        assert.strictEqual(docKeydownAdds, 1, 'document keydown listener must be registered exactly once');
        assert.strictEqual(document.documentElement.getAttribute('data-wk-dropdown-doc'), 'true');
    });
});
