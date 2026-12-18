import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, type DomTestEnv } from './dom-test-helper';
import { bootAccordions, initAccordions } from './accordion-item';

function accordionHtml(id: string, group?: string, open = false): string {
    return `
        <div class="wk-acc" id="${id}" data-accordion-item ${group ? `data-group="${group}"` : ''} ${open ? 'data-open="true"' : ''}>
            <button type="button" aria-expanded="${open ? 'true' : 'false'}" aria-controls="${id}-panel" data-acc-btn>
                Title ${id}
            </button>
            <div id="${id}-panel" role="region" data-acc-panel ${open ? '' : 'hidden'}>
                Body ${id}
            </div>
        </div>
    `;
}

describe('AccordionItem controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('toggles disclosure, enforces single-open group, and closes on Escape with focus return', () => {
        env = setupDom({
            html: `${accordionHtml('a1', 'faq', true)}${accordionHtml('a2', 'faq', false)}`,
            reducedMotion: true,
        });
        initAccordions();

        const a1 = document.getElementById('a1') as HTMLElement;
        const btn1 = a1.querySelector('[data-acc-btn]') as HTMLButtonElement;
        const panel1 = a1.querySelector('[data-acc-panel]') as HTMLElement;

        const a2 = document.getElementById('a2') as HTMLElement;
        const btn2 = a2.querySelector('[data-acc-btn]') as HTMLButtonElement;
        const panel2 = a2.querySelector('[data-acc-panel]') as HTMLElement;

        assert.strictEqual(panel1.hidden, false);
        assert.strictEqual(panel2.hidden, true);

        // Opening a2 closes sibling a1 in the same group
        btn2.click();
        assert.strictEqual(btn2.getAttribute('aria-expanded'), 'true');
        assert.strictEqual(a2.getAttribute('data-open'), 'true');
        assert.strictEqual(panel2.hidden, false);

        assert.strictEqual(btn1.getAttribute('aria-expanded'), 'false');
        assert.strictEqual(a1.hasAttribute('data-open'), false);
        assert.strictEqual(panel1.hidden, true);

        // Escape inside a2 closes it and returns focus to btn2
        a2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.strictEqual(btn2.getAttribute('aria-expanded'), 'false');
        assert.strictEqual(panel2.hidden, true);
        assert.strictEqual(document.activeElement, btn2);
    });

    it('defers hiding panel by 220ms when reduced motion is off and wires new items on astro:page-load', () => {
        env = setupDom({
            html: accordionHtml('timed', undefined, true),
            reducedMotion: false,
        });

        const timers: Array<{ fn: () => void; ms: number }> = [];
        env.window.setTimeout = ((fn: () => void, ms?: number) => {
            timers.push({ fn, ms: ms ?? 0 });
            return timers.length;
        }) as unknown as typeof window.setTimeout;

        bootAccordions();

        const btn = document.querySelector('[data-acc-btn]') as HTMLButtonElement;
        const panel = document.querySelector('[data-acc-panel]') as HTMLElement;

        btn.click();
        assert.strictEqual(btn.getAttribute('aria-expanded'), 'false');
        assert.strictEqual(panel.hidden, false, 'panel stays visible until exit timer fires');
        assert.strictEqual(timers.length, 1);
        assert.strictEqual(timers[0].ms, 220);

        timers[0].fn();
        assert.strictEqual(panel.hidden, true);

        // New accordion added on astro:page-load gets wired
        const added = document.createElement('div');
        added.innerHTML = accordionHtml('a3');
        document.body.appendChild(added);
        env.dispatchPageLoad();

        const a3 = document.getElementById('a3') as HTMLElement;
        assert.strictEqual(a3.getAttribute('data-wired'), 'true');
        (a3.querySelector('[data-acc-btn]') as HTMLButtonElement).click();
        assert.strictEqual(a3.getAttribute('data-open'), 'true');
    });
});
