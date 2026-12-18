import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { setupDom, type DomTestEnv } from '../../lib/widgets/dom-test-helper';
import { SplitReveal } from './SplitReveal';

describe('SplitReveal React component', () => {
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

    it('renders staggered word spans hidden until intersection, then reveals and disconnects observer', async () => {
        env = setupDom({ html: `<div id="app"></div>` });
        const io = env.installIntersectionObserver();

        const container = document.getElementById('app') as HTMLElement;
        root = createRoot(container);

        await act(async () => {
            root?.render(
                React.createElement(SplitReveal, {
                    text: 'Calm web craft',
                    as: 'h1',
                    delayMs: 50,
                    staggerMs: 25,
                }),
            );
        });

        const heading = container.querySelector('h1.split-reveal-container') as HTMLElement;
        assert.ok(heading);
        const wordSpans = [...heading.querySelectorAll('span > span')] as HTMLElement[];
        assert.deepStrictEqual(
            wordSpans.map((s) => s.textContent),
            ['Calm', 'web', 'craft'],
        );
        assert.strictEqual(wordSpans[0].style.opacity, '0');
        assert.strictEqual(wordSpans[0].style.transform, 'translateY(110%)');
        assert.strictEqual(wordSpans[0].style.transitionDelay, '50ms');
        assert.strictEqual(wordSpans[1].style.transitionDelay, '75ms');
        assert.strictEqual(wordSpans[2].style.transitionDelay, '100ms');

        // Reveal on intersection
        await act(async () => {
            io.trigger(heading, true);
        });

        assert.strictEqual(wordSpans[0].style.opacity, '1');
        assert.strictEqual(wordSpans[0].style.transform, 'translateY(0)');
        assert.strictEqual(io.instances[0].disconnected, true, 'observer disconnects once revealed');
    });
});
