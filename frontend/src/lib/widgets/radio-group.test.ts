import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, type DomTestEnv } from './dom-test-helper';
import { bootRadioGroups, initRadioGroups } from './radio-group';

function radioHtml(name = 'tier'): string {
    return `
        <div class="wk-radio" role="radiogroup" id="rg-${name}" data-radiogroup data-name="${name}" data-value="a">
            <button type="button" role="radio" aria-checked="true" tabindex="0" class="wk-radio-card is-selected" data-radio-option data-radio-value="a">A</button>
            <button type="button" role="radio" aria-checked="false" aria-disabled="true" disabled tabindex="-1" class="wk-radio-card is-disabled" data-radio-option data-radio-value="b">B</button>
            <button type="button" role="radio" aria-checked="false" tabindex="-1" class="wk-radio-card" data-radio-option data-radio-value="c">C</button>
            <button type="button" role="radio" aria-checked="false" tabindex="-1" class="wk-radio-card" data-radio-option data-radio-value="d">D</button>
        </div>
    `;
}

describe('RadioGroup controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('handles click selection, skips disabled options on arrows/Home/End, and emits wk-radio-change', () => {
        env = setupDom({ html: radioHtml('tier') });
        initRadioGroups();

        const root = document.getElementById('rg-tier') as HTMLElement;
        const opts = [...root.querySelectorAll('[data-radio-option]')] as HTMLButtonElement[];
        const events: Array<{ name: string; value: string }> = [];
        root.addEventListener('wk-radio-change', (e) => {
            events.push((e as CustomEvent<{ name: string; value: string }>).detail);
        });

        // Re-clicking already selected is a no-op
        opts[0].click();
        assert.strictEqual(events.length, 0);

        // Clicking disabled option is a no-op
        opts[1].click();
        assert.strictEqual(root.getAttribute('data-value'), 'a');
        assert.strictEqual(events.length, 0);

        // ArrowRight skips disabled B and selects C
        opts[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        assert.strictEqual(root.getAttribute('data-value'), 'c');
        assert.strictEqual(opts[2].getAttribute('aria-checked'), 'true');
        assert.strictEqual(opts[2].tabIndex, 0);
        assert.strictEqual(opts[0].tabIndex, -1);
        assert.strictEqual(document.activeElement, opts[2]);
        assert.deepStrictEqual(events, [{ name: 'tier', value: 'c' }]);

        // End selects D
        opts[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
        assert.strictEqual(root.getAttribute('data-value'), 'd');
        assert.strictEqual(document.activeElement, opts[3]);

        // Home selects A
        opts[3].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
        assert.strictEqual(root.getAttribute('data-value'), 'a');
        assert.strictEqual(document.activeElement, opts[0]);

        // ArrowUp wraps to D
        opts[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        assert.strictEqual(root.getAttribute('data-value'), 'd');
    });

    it('wires new radiogroups on astro:page-load idempotently', () => {
        env = setupDom({ html: radioHtml('first') });
        bootRadioGroups();

        const wrap = document.createElement('div');
        wrap.innerHTML = radioHtml('second');
        document.body.appendChild(wrap);
        env.dispatchPageLoad();

        const second = document.getElementById('rg-second') as HTMLElement;
        assert.strictEqual(second.getAttribute('data-wired'), 'true');
        const cBtn = second.querySelector('[data-radio-value="c"]') as HTMLButtonElement;
        cBtn.click();
        assert.strictEqual(second.getAttribute('data-value'), 'c');
    });
});
