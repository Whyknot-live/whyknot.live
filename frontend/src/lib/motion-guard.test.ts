import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert';
import {
    createMotionLoopController,
    hasWebGLSupport,
    isSaveDataEnabled,
    prefersReducedMotion,
    shouldAnimate,
    shouldInitWebGL,
} from './motion-guard';

const originalWindow = globalThis.window;
const originalNavigator = globalThis.navigator;
const originalDocument = globalThis.document;

function restoreGlobals() {
    if (originalWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
    } else {
        Object.defineProperty(globalThis, 'window', { value: originalWindow, configurable: true, writable: true });
    }
    if (originalNavigator === undefined) {
        delete (globalThis as { navigator?: unknown }).navigator;
    } else {
        Object.defineProperty(globalThis, 'navigator', { value: originalNavigator, configurable: true, writable: true });
    }
    if (originalDocument === undefined) {
        delete (globalThis as { document?: unknown }).document;
    } else {
        Object.defineProperty(globalThis, 'document', { value: originalDocument, configurable: true, writable: true });
    }
}

afterEach(() => {
    restoreGlobals();
});

describe('motion-guard capability and preference checks', () => {
    it('returns safe defaults when browser globals are unavailable', () => {
        delete (globalThis as { window?: unknown }).window;
        delete (globalThis as { navigator?: unknown }).navigator;

        assert.strictEqual(prefersReducedMotion(), false);
        assert.strictEqual(isSaveDataEnabled(), false);
        assert.strictEqual(hasWebGLSupport(), false);
        assert.strictEqual(shouldAnimate(), true);
        assert.strictEqual(shouldInitWebGL(), false);
    });

    it('blocks animation and WebGL when prefers-reduced-motion: reduce is active', () => {
        Object.defineProperty(globalThis, 'window', {
            value: {
                matchMedia: () => ({ matches: true }),
                WebGLRenderingContext: function WebGLRenderingContext() {},
            },
            configurable: true,
            writable: true,
        });
        Object.defineProperty(globalThis, 'navigator', {
            value: { connection: { saveData: false } },
            configurable: true,
            writable: true,
        });

        assert.strictEqual(prefersReducedMotion(), true);
        assert.strictEqual(shouldAnimate(), false);
        assert.strictEqual(shouldInitWebGL(), false);
    });

    it('blocks animation and WebGL when navigator.connection.saveData is true', () => {
        Object.defineProperty(globalThis, 'window', {
            value: {
                matchMedia: () => ({ matches: false }),
                WebGLRenderingContext: function WebGLRenderingContext() {},
            },
            configurable: true,
            writable: true,
        });
        Object.defineProperty(globalThis, 'navigator', {
            value: { connection: { saveData: true } },
            configurable: true,
            writable: true,
        });

        assert.strictEqual(isSaveDataEnabled(), true);
        assert.strictEqual(shouldAnimate(), false);
        assert.strictEqual(shouldInitWebGL(), false);
    });

    it('blocks WebGL when WebGLRenderingContext is missing', () => {
        Object.defineProperty(globalThis, 'window', {
            value: {
                matchMedia: () => ({ matches: false }),
            },
            configurable: true,
            writable: true,
        });
        Object.defineProperty(globalThis, 'navigator', {
            value: {},
            configurable: true,
            writable: true,
        });

        assert.strictEqual(shouldAnimate(), true);
        assert.strictEqual(hasWebGLSupport(), false);
        assert.strictEqual(shouldInitWebGL(), false);
    });

    it('allows WebGL when motion is allowed, saveData is false, and WebGL exists', () => {
        Object.defineProperty(globalThis, 'window', {
            value: {
                matchMedia: () => ({ matches: false }),
                WebGLRenderingContext: function WebGLRenderingContext() {},
            },
            configurable: true,
            writable: true,
        });
        Object.defineProperty(globalThis, 'navigator', {
            value: { connection: { saveData: false } },
            configurable: true,
            writable: true,
        });

        assert.strictEqual(shouldAnimate(), true);
        assert.strictEqual(shouldInitWebGL(), true);
    });
});

describe('createMotionLoopController', () => {
    it('pauses on off-screen intersection and document.hidden, and cleans up on destroy', () => {
        const observers: Array<(entries: Array<{ target: Element; isIntersecting: boolean }>) => void> = [];
        let disconnected = false;
        const docListeners = new Map<string, () => void>();
        let docHidden = false;
        const target = {} as Element;

        class MockIntersectionObserver {
            constructor(cb: (entries: Array<{ target: Element; isIntersecting: boolean }>) => void) {
                observers.push(cb);
            }
            observe() {}
            disconnect() {
                disconnected = true;
            }
        }

        Object.defineProperty(globalThis, 'IntersectionObserver', {
            value: MockIntersectionObserver,
            configurable: true,
            writable: true,
        });
        Object.defineProperty(globalThis, 'window', {
            value: {
                IntersectionObserver: MockIntersectionObserver,
                matchMedia: () => ({
                    matches: false,
                    addEventListener() {},
                    removeEventListener() {},
                }),
            },
            configurable: true,
            writable: true,
        });
        Object.defineProperty(globalThis, 'navigator', {
            value: { connection: { saveData: false } },
            configurable: true,
            writable: true,
        });
        Object.defineProperty(globalThis, 'document', {
            value: {
                get hidden() {
                    return docHidden;
                },
                addEventListener(event: string, fn: () => void) {
                    docListeners.set(event, fn);
                },
                removeEventListener(event: string) {
                    docListeners.delete(event);
                },
            },
            configurable: true,
            writable: true,
        });

        let resumes = 0;
        let pauses = 0;
        const controller = createMotionLoopController({
            target,
            onResume: () => {
                resumes += 1;
            },
            onPause: () => {
                pauses += 1;
            },
        });

        controller.start();
        assert.strictEqual(resumes, 1);
        assert.strictEqual(controller.isActive(), true);

        // Scroll out of viewport
        observers[0]?.([{ target, isIntersecting: false }]);
        assert.strictEqual(pauses, 1);
        assert.strictEqual(controller.isActive(), false);

        // Scroll back into viewport
        observers[0]?.([{ target, isIntersecting: true }]);
        assert.strictEqual(resumes, 2);
        assert.strictEqual(controller.isActive(), true);

        // Hide tab
        docHidden = true;
        docListeners.get('visibilitychange')?.();
        assert.strictEqual(pauses, 2);
        assert.strictEqual(controller.isActive(), false);

        // Show tab again
        docHidden = false;
        docListeners.get('visibilitychange')?.();
        assert.strictEqual(resumes, 3);
        assert.strictEqual(controller.isActive(), true);

        // Destroy cleans up listeners, observer, and pauses active loop
        controller.destroy();
        assert.strictEqual(pauses, 3);
        assert.strictEqual(controller.isActive(), false);
        assert.strictEqual(disconnected, true);
        assert.strictEqual(docListeners.has('visibilitychange'), false);
    });
});
