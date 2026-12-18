import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { setupDom, type DomTestEnv } from '../../lib/widgets/dom-test-helper';
import { SpotlightCard } from './SpotlightCard';

describe('SpotlightCard React component', () => {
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

    it('tracks pointer coordinates and toggles spotlight overlay opacity on hover', async () => {
        env = setupDom({ html: `<div id="app"></div>` });
        const container = document.getElementById('app') as HTMLElement;
        root = createRoot(container);

        await act(async () => {
            root?.render(
                React.createElement(
                    SpotlightCard,
                    {
                        spotlightSize: 200,
                        className: 'demo-card',
                    } as Parameters<typeof SpotlightCard>[0],
                    React.createElement('p', null, 'Card body'),
                ),
            );
        });

        const card = container.querySelector('.spotlight-card-root.demo-card') as HTMLElement;
        assert.ok(card);
        assert.strictEqual(card.textContent, 'Card body');

        const overlay = card.querySelector('[aria-hidden="true"]') as HTMLElement;
        assert.ok(overlay);
        assert.strictEqual(overlay.style.opacity, '0');

        card.getBoundingClientRect = () =>
            ({
                left: 100,
                top: 50,
                right: 400,
                bottom: 250,
                width: 300,
                height: 200,
                x: 100,
                y: 50,
                toJSON: () => ({}),
            }) as DOMRect;

        await act(async () => {
            card.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
        });
        assert.strictEqual(overlay.style.opacity, '1');

        await act(async () => {
            card.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 160, clientY: 90 }));
        });
        assert.match(overlay.style.background, /200px circle at 60px 40px/);

        await act(async () => {
            card.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
        });
        assert.strictEqual(overlay.style.opacity, '0');
    });
});
