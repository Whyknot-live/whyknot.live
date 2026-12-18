import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { setupDom, type DomTestEnv } from '../../lib/widgets/dom-test-helper';
import { CountUp } from './CountUp';

describe('CountUp React component', () => {
    let env: DomTestEnv | null = null;
    let root: Root | null = null;

    afterEach(async () => {
        if (root) {
            await act(async () => {
                root?.unmount();
            });
            root = null;
        }
        if (env) {
            await env.cleanup();
            env = null;
        }
    });

    it('renders initial value formatted with prefix/suffix/decimals and animates to target on intersection', async () => {
        env = setupDom({ html: `<div id="app"></div>` });
        const io = env.installIntersectionObserver();
        const raf = env.installRafQueue();

        const container = document.getElementById('app') as HTMLElement;
        root = createRoot(container);

        await act(async () => {
            root?.render(
                React.createElement(CountUp, {
                    from: 0,
                    to: 1250.5,
                    duration: 1,
                    decimals: 1,
                    prefix: '$',
                    suffix: '+',
                }),
            );
        });

        const span = container.querySelector('.count-up-val') as HTMLElement;
        assert.ok(span);
        assert.strictEqual(span.textContent, '$0.0+');
        assert.strictEqual(io.instances.length, 1);

        // Trigger intersection -> schedules animation frame
        await act(async () => {
            io.trigger(span, true);
        });
        assert.strictEqual(raf.pending(), 1);

        // First frame establishes startTime (t = 100ms), progress = 0
        await act(async () => {
            raf.flushNext(100);
        });
        assert.strictEqual(raf.pending(), 1);

        // Mid-flight frame (t = 600ms, progress = 0.5)
        await act(async () => {
            raf.flushNext(600);
        });
        assert.notStrictEqual(span.textContent, '$0.0+');
        assert.strictEqual(raf.pending(), 1);

        // Final frame (t = 1100ms, progress = 1.0) lands cleanly on exact target
        await act(async () => {
            raf.flushNext(1100);
        });
        assert.strictEqual(span.textContent, '$1,250.5+');
        assert.strictEqual(raf.pending(), 0);

        // Second intersection does not restart animation
        await act(async () => {
            io.trigger(span, true);
        });
        assert.strictEqual(raf.pending(), 0);

        // Unmount disconnects observer
        await act(async () => {
            root?.unmount();
            root = null;
        });
        assert.strictEqual(io.instances[0].disconnected, true);
    });
});
