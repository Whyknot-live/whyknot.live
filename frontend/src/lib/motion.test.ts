import { describe, it } from 'node:test';
import assert from 'node:assert';
import { getReducedMotion, subscribeReducedMotion } from './motion';

function installMockEnv(initialMatches: boolean, initialAttr: string | null = null) {
    let matches = initialMatches;
    let attr = initialAttr;
    const mediaListeners = new Set<() => void>();
    const mutationCallbacks = new Set<() => void>();

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevMutationObserver = globalThis.MutationObserver;

    const mql = {
        get matches() {
            return matches;
        },
        addEventListener(_type: string, fn: () => void) {
            mediaListeners.add(fn);
        },
        removeEventListener(_type: string, fn: () => void) {
            mediaListeners.delete(fn);
        },
    };

    const documentElement = {
        getAttribute(name: string) {
            return name === 'data-motion' ? attr : null;
        },
        setAttribute(name: string, value: string) {
            if (name === 'data-motion') {
                attr = value;
                mutationCallbacks.forEach((cb) => cb());
            }
        },
        removeAttribute(name: string) {
            if (name === 'data-motion') {
                attr = null;
                mutationCallbacks.forEach((cb) => cb());
            }
        },
    };

    class MockMutationObserver {
        private cb: () => void;
        constructor(cb: () => void) {
            this.cb = cb;
        }
        observe() {
            mutationCallbacks.add(this.cb);
        }
        disconnect() {
            mutationCallbacks.delete(this.cb);
        }
    }

    (globalThis as unknown as { window: unknown }).window = {
        matchMedia: () => mql,
    };
    (globalThis as unknown as { document: unknown }).document = {
        documentElement,
    };
    (globalThis as unknown as { MutationObserver: unknown }).MutationObserver = MockMutationObserver;

    return {
        setMediaMatches(next: boolean) {
            matches = next;
            mediaListeners.forEach((fn) => fn());
        },
        setDataMotion(next: string | null) {
            if (next === null) documentElement.removeAttribute('data-motion');
            else documentElement.setAttribute('data-motion', next);
        },
        listenerCount() {
            return mediaListeners.size + mutationCallbacks.size;
        },
        restore() {
            (globalThis as unknown as { window: unknown }).window = prevWindow;
            (globalThis as unknown as { document: unknown }).document = prevDocument;
            (globalThis as unknown as { MutationObserver: unknown }).MutationObserver = prevMutationObserver;
        },
    };
}

describe('motion preference helper', () => {
    it('returns false in non-browser SSR environments', () => {
        assert.strictEqual(getReducedMotion(), false);
        const unsub = subscribeReducedMotion(() => {});
        assert.strictEqual(typeof unsub, 'function');
        unsub();
    });

    it('reads both matchMedia and :root[data-motion="reduced"]', () => {
        const env = installMockEnv(false, null);
        try {
            assert.strictEqual(getReducedMotion(), false);

            env.setDataMotion('reduced');
            assert.strictEqual(getReducedMotion(), true);

            env.setDataMotion('full');
            assert.strictEqual(getReducedMotion(), false);

            env.setMediaMatches(true);
            assert.strictEqual(getReducedMotion(), true);
        } finally {
            env.restore();
        }
    });

    it('notifies subscribers on dynamic changes and cleans up listeners', () => {
        const env = installMockEnv(false, 'full');
        try {
            const events: boolean[] = [];
            const unsubscribe = subscribeReducedMotion((reduced) => {
                events.push(reduced);
            });

            assert.strictEqual(env.listenerCount(), 2);

            // Toggle via media query
            env.setMediaMatches(true);
            assert.deepStrictEqual(events, [true]);

            // Redundant attribute set while already reduced does not duplicate
            env.setDataMotion('reduced');
            assert.deepStrictEqual(events, [true]);

            // Clearing media query alone keeps reduced true because data-motion="reduced"
            env.setMediaMatches(false);
            assert.deepStrictEqual(events, [true]);

            // Clearing data-motion transitions back to false
            env.setDataMotion('full');
            assert.deepStrictEqual(events, [true, false]);

            unsubscribe();
            assert.strictEqual(env.listenerCount(), 0);
        } finally {
            env.restore();
        }
    });
});
