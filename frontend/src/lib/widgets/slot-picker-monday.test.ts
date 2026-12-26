import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, type DomTestEnv } from './dom-test-helper';
import { initSlotPickers } from './slot-picker';

describe('uncapped Monday slot picker', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('keeps capacity-zero Mondays open and selectable', async () => {
        env = setupDom({
            html: `
                <div data-slot-picker data-days="60">
                    <p>Every launch starts on a Monday and gets a full week of votes.</p>
                    <p data-slot-status></p>
                    <div data-slot-options role="radiogroup"></div>
                </div>
            `,
        });
        env.stubFetch((async () => new Response(JSON.stringify([
            { date: '2026-12-21', capacity: 0, available: 1 },
            { date: '2026-12-28', capacity: 0, available: 1 },
        ]), { status: 200, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch);

        await initSlotPickers();

        const cards = [...document.querySelectorAll('button.slot-option-card')] as HTMLButtonElement[];
        assert.equal(cards.length, 2);
        assert.ok(cards.every((card) => !card.disabled));
        assert.ok(cards.every((card) => card.querySelector('.slot-card-badge')?.textContent === 'Open'));
        assert.equal(cards[0].getAttribute('aria-checked'), 'true');
        assert.match(document.body.textContent ?? '', /Every launch starts on a Monday and gets a full week of votes\./);

        cards[1].click();
        assert.equal(cards[1].getAttribute('aria-checked'), 'true');
        assert.equal((document.querySelector('[data-slot-picker]') as HTMLElement).dataset.value, '2026-12-28');
    });
});
