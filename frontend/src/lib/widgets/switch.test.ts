import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, type DomTestEnv } from './dom-test-helper';
import { bootSwitches, initSwitches } from './switch';

describe('Switch controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('toggles aria-checked, dispatches wk-switch-change, and ignores disabled switches', () => {
        env = setupDom({
            html: `
                <button type="button" id="sw-1" role="switch" aria-checked="false" data-switch></button>
                <button type="button" id="sw-disabled" role="switch" aria-checked="false" data-switch disabled></button>
            `,
        });
        initSwitches();

        const sw1 = document.getElementById('sw-1') as HTMLButtonElement;
        const swDisabled = document.getElementById('sw-disabled') as HTMLButtonElement;
        const events: Array<{ id: string; checked: boolean }> = [];
        document.addEventListener('wk-switch-change', (e) => {
            events.push((e as CustomEvent<{ id: string; checked: boolean }>).detail);
        });

        sw1.click();
        assert.strictEqual(sw1.getAttribute('aria-checked'), 'true');
        assert.deepStrictEqual(events, [{ id: 'sw-1', checked: true }]);

        sw1.click();
        assert.strictEqual(sw1.getAttribute('aria-checked'), 'false');
        assert.deepStrictEqual(events, [
            { id: 'sw-1', checked: true },
            { id: 'sw-1', checked: false },
        ]);

        swDisabled.click();
        assert.strictEqual(swDisabled.getAttribute('aria-checked'), 'false');
        assert.strictEqual(events.length, 2);
    });

    it('wires new switches on astro:page-load without duplicating listeners', () => {
        env = setupDom({
            html: `<button type="button" id="sw-a" role="switch" aria-checked="false" data-switch></button>`,
        });
        bootSwitches();

        const swB = document.createElement('button');
        swB.type = 'button';
        swB.id = 'sw-b';
        swB.setAttribute('role', 'switch');
        swB.setAttribute('aria-checked', 'false');
        swB.setAttribute('data-switch', '');
        document.body.appendChild(swB);

        env.dispatchPageLoad();

        const swA = document.getElementById('sw-a') as HTMLButtonElement;
        swA.click();
        assert.strictEqual(swA.getAttribute('aria-checked'), 'true', 'original switch toggles once');

        swB.click();
        assert.strictEqual(
            swB.getAttribute('aria-checked'),
            'true',
            'newly added switch toggles after astro:page-load',
        );
    });
});
