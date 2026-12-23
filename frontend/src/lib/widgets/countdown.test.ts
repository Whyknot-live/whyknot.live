import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { setupDom, type DomTestEnv } from './dom-test-helper';
import { initCountdowns, tickCountdowns } from './countdown';

function countdownHtml(iso: string, id = 'cd'): string {
    return `
        <div class="countdown-timer" id="${id}" data-countdown="${iso}" role="timer">
            <div data-part="days">00</div>
            <div data-part="hours">00</div>
            <div data-part="mins">00</div>
            <div data-part="secs">00</div>
        </div>
    `;
}

describe('Countdown controller', () => {
    let env: DomTestEnv | null = null;

    afterEach(async () => {
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('computes padded days/hours/mins/secs and clamps past or invalid dates to 00', () => {
        const now = Date.UTC(2026, 11, 15, 0, 0, 0);
        // +2 days, 3 hours, 4 mins, 5 secs
        const futureIso = new Date(now + (2 * 86400 + 3 * 3600 + 4 * 60 + 5) * 1000).toISOString();
        const pastIso = new Date(now - 60000).toISOString();

        env = setupDom({
            html: `${countdownHtml(futureIso, 'future')}${countdownHtml(pastIso, 'past')}${countdownHtml('not-a-date', 'bad')}`,
        });

        tickCountdowns(now);

        const read = (id: string) => {
            const root = document.getElementById(id) as HTMLElement;
            return {
                days: root.querySelector('[data-part="days"]')?.textContent,
                hours: root.querySelector('[data-part="hours"]')?.textContent,
                mins: root.querySelector('[data-part="mins"]')?.textContent,
                secs: root.querySelector('[data-part="secs"]')?.textContent,
            };
        };

        assert.deepStrictEqual(read('future'), { days: '02', hours: '03', mins: '04', secs: '05' });
        assert.deepStrictEqual(read('past'), { days: '00', hours: '00', mins: '00', secs: '00' });
        assert.deepStrictEqual(read('bad'), { days: '00', hours: '00', mins: '00', secs: '00' });
    });

    it('registers a single 1000ms interval guarded by window.whyknotCountdownInit', () => {
        const futureIso = new Date(Date.now() + 90_000).toISOString();
        env = setupDom({ html: countdownHtml(futureIso) });

        let intervalCount = 0;
        let intervalMs = 0;
        env.window.setInterval = ((_fn: () => void, ms?: number) => {
            intervalCount += 1;
            intervalMs = ms ?? 0;
            return intervalCount;
        }) as unknown as typeof window.setInterval;

        const first = initCountdowns();
        const second = initCountdowns();

        assert.strictEqual(first, 1);
        assert.strictEqual(second, null);
        assert.strictEqual(intervalCount, 1);
        assert.strictEqual(intervalMs, 1000);
    });
});
