import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    createWebGLLifecycle,
    registerLazyWebGLMount,
    type DisposableScene,
    type DocumentLike,
    type IntersectionObserverEntryLike,
    type IntersectionObserverInstanceLike,
    type WebGLFrameState,
    type WebGLLifecycleEnv,
    type WebGLLoopRenderer,
    type WindowLike,
} from './webgl-lifecycle';

interface ListenerRecord {
    type: string;
    listener: EventListenerOrEventListenerObject;
    options?: boolean | AddEventListenerOptions;
}

class FakeEventTarget {
    readonly listeners: ListenerRecord[] = [];

    addEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions,
    ): void {
        const record: ListenerRecord = { type, listener, options };
        if (typeof options === 'object' && options?.signal) {
            if (options.signal.aborted) return;
            options.signal.addEventListener('abort', () => {
                this.removeEventListener(type, listener, options);
            });
        }
        this.listeners.push(record);
    }

    removeEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject,
        _options?: boolean | AddEventListenerOptions,
    ): void {
        const idx = this.listeners.findIndex((r) => r.type === type && r.listener === listener);
        if (idx !== -1) this.listeners.splice(idx, 1);
    }

    dispatch(type: string): void {
        const snapshot = this.listeners.filter((r) => r.type === type);
        for (const rec of snapshot) {
            if (typeof rec.options === 'object' && rec.options?.once) {
                this.removeEventListener(rec.type, rec.listener, rec.options);
            }
            if (typeof rec.listener === 'function') {
                rec.listener({ type } as Event);
            } else {
                rec.listener.handleEvent({ type } as Event);
            }
        }
    }
}

class FakeWindow extends FakeEventTarget implements WindowLike {
    scrollY = 0;
    innerHeight = 800;
    innerWidth = 1280;
}

class FakeDocument extends FakeEventTarget implements DocumentLike {
    hidden = false;
}

interface FakeIOHandle {
    instance: IntersectionObserverInstanceLike;
    target: Element | null;
    disconnected: boolean;
    options?: IntersectionObserverInit;
    trigger(isIntersecting: boolean): void;
}

function createTestHarness() {
    const win = new FakeWindow();
    const doc = new FakeDocument();
    const ioHandles: FakeIOHandle[] = [];

    class FakeIntersectionObserver implements IntersectionObserverInstanceLike {
        private cb: (
            entries: IntersectionObserverEntryLike[],
            observer: IntersectionObserverInstanceLike,
        ) => void;
        private handle: FakeIOHandle;

        constructor(
            cb: (
                entries: IntersectionObserverEntryLike[],
                observer: IntersectionObserverInstanceLike,
            ) => void,
            options?: IntersectionObserverInit,
        ) {
            this.cb = cb;
            this.handle = {
                instance: this,
                target: null,
                disconnected: false,
                options,
                trigger: (isIntersecting: boolean) => {
                    if (this.handle.disconnected) return;
                    this.cb([{ isIntersecting }], this);
                },
            };
            ioHandles.push(this.handle);
        }

        observe(target: Element): void {
            this.handle.target = target;
        }

        disconnect(): void {
            this.handle.disconnected = true;
        }
    }

    let nowMs = 1000;
    let nextRafId = 1;
    const rafQueue = new Map<number, FrameRequestCallback>();
    const cancelledRafIds: number[] = [];

    const env: WebGLLifecycleEnv = {
        window: win,
        document: doc,
        IntersectionObserver: FakeIntersectionObserver,
        requestAnimationFrame: (cb) => {
            const id = nextRafId++;
            rafQueue.set(id, cb);
            return id;
        },
        cancelAnimationFrame: (id) => {
            cancelledRafIds.push(id);
            rafQueue.delete(id);
        },
        now: () => nowMs,
    };

    const advanceTime = (ms: number) => {
        nowMs += ms;
    };

    const flushRaf = () => {
        const entries = Array.from(rafQueue.entries());
        rafQueue.clear();
        for (const [, cb] of entries) {
            cb(nowMs);
        }
    };

    return {
        win,
        doc,
        env,
        ioHandles,
        rafQueue,
        cancelledRafIds,
        advanceTime,
        flushRaf,
    };
}

function createFakeRenderer() {
    let activeLoop: ((time: number) => void) | null = null;
    const loopCalls: Array<((time: number) => void) | null> = [];
    let disposeCount = 0;

    const renderer: WebGLLoopRenderer = {
        setAnimationLoop(cb) {
            activeLoop = cb;
            loopCalls.push(cb);
        },
        dispose() {
            disposeCount += 1;
        },
    };

    return {
        renderer,
        loopCalls,
        get activeLoop() {
            return activeLoop;
        },
        get disposeCount() {
            return disposeCount;
        },
        step(time = 0) {
            activeLoop?.(time);
        },
    };
}

describe('createWebGLLifecycle', () => {
    it('pauses Three.js setAnimationLoop off-screen and resumes on re-entry', () => {
        const h = createTestHarness();
        const r = createFakeRenderer();
        const host = {} as Element;
        const frames: WebGLFrameState[] = [];

        const controller = createWebGLLifecycle({
            host,
            renderer: r.renderer,
            mode: 'three',
            onFrame: (f) => frames.push(f),
            env: h.env,
        });

        assert.strictEqual(controller.isRunning, true);
        assert.notStrictEqual(r.activeLoop, null);

        r.step();
        assert.strictEqual(frames.length, 1);

        // Scroll off-screen -> must call setAnimationLoop(null)
        h.ioHandles[0].trigger(false);
        assert.strictEqual(controller.isRunning, false);
        assert.strictEqual(r.activeLoop, null);
        assert.strictEqual(r.loopCalls[r.loopCalls.length - 1], null);

        // Stepping while paused produces zero frames
        r.step();
        assert.strictEqual(frames.length, 1);

        // Scroll back into view -> resumes loop
        h.ioHandles[0].trigger(true);
        assert.strictEqual(controller.isRunning, true);
        assert.notStrictEqual(r.activeLoop, null);
        r.step();
        assert.strictEqual(frames.length, 2);

        controller.dispose();
    });

    it('pauses manual RAF loops with cancelAnimationFrame when off-screen or hidden', () => {
        const h = createTestHarness();
        const r = createFakeRenderer();
        const host = {} as Element;
        let frameCount = 0;

        const controller = createWebGLLifecycle({
            host,
            renderer: r.renderer,
            mode: 'raf',
            intersectionOptions: { threshold: 0.05 },
            onFrame: () => {
                frameCount += 1;
            },
            env: h.env,
        });

        assert.strictEqual(h.ioHandles[0].options?.threshold, 0.05);
        assert.strictEqual(h.rafQueue.size, 1);

        h.flushRaf();
        assert.strictEqual(frameCount, 1);
        assert.strictEqual(h.rafQueue.size, 1);

        // Scroll off-screen -> cancels pending RAF
        h.ioHandles[0].trigger(false);
        assert.strictEqual(controller.isRunning, false);
        assert.strictEqual(h.rafQueue.size, 0);
        assert.strictEqual(h.cancelledRafIds.length, 1);

        // Re-enter viewport -> schedules RAF again
        h.ioHandles[0].trigger(true);
        assert.strictEqual(controller.isRunning, true);
        assert.strictEqual(h.rafQueue.size, 1);

        // Hide tab -> cancels pending RAF
        h.doc.hidden = true;
        h.doc.dispatch('visibilitychange');
        assert.strictEqual(controller.isRunning, false);
        assert.strictEqual(h.rafQueue.size, 0);
        assert.strictEqual(h.cancelledRafIds.length, 2);

        controller.dispose();
    });

    it('requires both viewport intersection and visible tab to run', () => {
        const h = createTestHarness();
        const r = createFakeRenderer();
        const host = {} as Element;

        const controller = createWebGLLifecycle({
            host,
            renderer: r.renderer,
            mode: 'three',
            onFrame: () => {},
            env: h.env,
        });

        // Both hidden and off-screen
        h.doc.hidden = true;
        h.doc.dispatch('visibilitychange');
        h.ioHandles[0].trigger(false);
        assert.strictEqual(controller.isRunning, false);

        // Tab returns while still off-screen -> stays paused
        h.doc.hidden = false;
        h.doc.dispatch('visibilitychange');
        assert.strictEqual(controller.isRunning, false);
        assert.strictEqual(r.activeLoop, null);

        // Scrolls into view while tab is visible -> resumes
        h.ioHandles[0].trigger(true);
        assert.strictEqual(controller.isRunning, true);
        assert.notStrictEqual(r.activeLoop, null);

        controller.dispose();
    });

    it('pauses elapsed time while off-screen or hidden so animations resume without a time jump', () => {
        const h = createTestHarness();
        const r = createFakeRenderer();
        const host = {} as Element;
        const frames: WebGLFrameState[] = [];

        const controller = createWebGLLifecycle({
            host,
            renderer: r.renderer,
            mode: 'three',
            onFrame: (f) => frames.push(f),
            env: h.env,
        });

        // Frame 1 at t=1000ms -> elapsed 0
        r.step();
        assert.strictEqual(frames[0].elapsed, 0);
        assert.strictEqual(frames[0].delta, 0);

        // Frame 2 at t=1500ms -> elapsed 0.5s
        h.advanceTime(500);
        r.step();
        assert.strictEqual(frames[1].elapsed, 0.5);
        assert.strictEqual(frames[1].delta, 0.5);

        // Pause for 60 seconds
        h.ioHandles[0].trigger(false);
        h.advanceTime(60_000);
        h.ioHandles[0].trigger(true);

        // First frame after resume -> delta 0, elapsed still 0.5s (no jump)
        r.step();
        assert.strictEqual(frames[2].delta, 0);
        assert.strictEqual(frames[2].elapsed, 0.5);

        // Next frame +100ms -> elapsed 0.6s
        h.advanceTime(100);
        r.step();
        assert.ok(Math.abs(frames[3].elapsed - 0.6) < 1e-9);
        assert.ok(Math.abs(frames[3].delta - 0.1) < 1e-9);

        controller.dispose();
    });

    it('tracks scrollY and viewport size via passive listeners without per-frame polling', () => {
        const h = createTestHarness();
        const r = createFakeRenderer();
        const host = {} as Element;
        const frames: WebGLFrameState[] = [];

        h.win.scrollY = 120;
        h.win.innerHeight = 900;
        h.win.innerWidth = 1440;

        const controller = createWebGLLifecycle({
            host,
            renderer: r.renderer,
            mode: 'three',
            trackScroll: true,
            onFrame: (f) => frames.push(f),
            env: h.env,
        });

        const scrollListener = h.win.listeners.find((l) => l.type === 'scroll');
        const resizeListener = h.win.listeners.find((l) => l.type === 'resize');
        assert.ok(scrollListener, 'registers scroll listener');
        assert.ok(resizeListener, 'registers resize listener');
        assert.strictEqual((scrollListener.options as AddEventListenerOptions)?.passive, true);
        assert.strictEqual((resizeListener.options as AddEventListenerOptions)?.passive, true);

        r.step();
        assert.strictEqual(frames[0].scrollY, 120);
        assert.strictEqual(frames[0].innerHeight, 900);
        assert.strictEqual(frames[0].innerWidth, 1440);

        // Mutating window without event does not change cached value (no per-frame polling)
        h.win.scrollY = 480;
        r.step();
        assert.strictEqual(frames[1].scrollY, 120);

        // Dispatching passive scroll & resize updates cached state
        h.win.dispatch('scroll');
        h.win.innerHeight = 1000;
        h.win.innerWidth = 1600;
        h.win.dispatch('resize');
        r.step();
        assert.strictEqual(frames[2].scrollY, 480);
        assert.strictEqual(frames[2].innerHeight, 1000);
        assert.strictEqual(frames[2].innerWidth, 1600);

        controller.dispose();
    });

    it('disposes loop, observers, listeners, Three.js scene resources, and renderer on astro:before-swap', () => {
        const h = createTestHarness();
        const r = createFakeRenderer();
        const host = {} as Element;

        let geoDisposed = 0;
        let sharedMatDisposed = 0;
        let arrayMatDisposed = 0;
        let mapDisposed = 0;
        let envDisposed = 0;
        let extraDisposed = 0;
        let onDisposeCalls = 0;
        let resizeObsDisconnected = 0;
        let mutationObsDisconnected = 0;

        const sharedMat = {
            map: { isTexture: true, dispose: () => { mapDisposed += 1; } },
            dispose: () => { sharedMatDisposed += 1; },
        };
        const arrayMat = {
            dispose: () => { arrayMatDisposed += 1; },
        };
        const geo = { dispose: () => { geoDisposed += 1; } };

        const scene: DisposableScene = {
            environment: { isTexture: true, dispose: () => { envDisposed += 1; } },
            traverse(cb) {
                cb({ geometry: geo, material: sharedMat });
                cb({ geometry: geo, material: [sharedMat, arrayMat] });
            },
        };

        const controller = createWebGLLifecycle({
            host,
            renderer: r.renderer,
            scene,
            mode: 'three',
            trackScroll: true,
            onFrame: () => {},
            onDispose: () => { onDisposeCalls += 1; },
            env: h.env,
        });

        controller.trackObserver({ disconnect: () => { resizeObsDisconnected += 1; } });
        controller.trackObserver({ disconnect: () => { mutationObsDisconnected += 1; } });
        controller.trackDisposable({ dispose: () => { extraDisposed += 1; } });

        // Component listener wired to controller.signal
        h.win.addEventListener('pointermove', () => {}, { passive: true, signal: controller.signal });
        assert.ok(h.win.listeners.some((l) => l.type === 'pointermove'));

        // Trigger astro:before-swap
        h.doc.dispatch('astro:before-swap');

        assert.strictEqual(controller.isDisposed, true);
        assert.strictEqual(controller.isRunning, false);
        assert.strictEqual(r.activeLoop, null);
        assert.strictEqual(h.ioHandles[0].disconnected, true);
        assert.strictEqual(resizeObsDisconnected, 1);
        assert.strictEqual(mutationObsDisconnected, 1);
        assert.strictEqual(controller.signal.aborted, true);
        assert.strictEqual(h.win.listeners.length, 0);
        assert.strictEqual(h.doc.listeners.length, 0);
        assert.strictEqual(geoDisposed, 1);
        assert.strictEqual(sharedMatDisposed, 1);
        assert.strictEqual(arrayMatDisposed, 1);
        assert.strictEqual(mapDisposed, 1);
        assert.strictEqual(envDisposed, 1);
        assert.strictEqual(extraDisposed, 1);
        assert.strictEqual(r.disposeCount, 1);
        assert.strictEqual(onDisposeCalls, 1);

        // Idempotent: subsequent pagehide or dispose() does not double-dispose
        h.win.dispatch('pagehide');
        controller.dispose();
        assert.strictEqual(r.disposeCount, 1);
        assert.strictEqual(onDisposeCalls, 1);
    });

    it('also disposes cleanly on pagehide', () => {
        const h = createTestHarness();
        const r = createFakeRenderer();
        const host = {} as Element;
        let disposed = false;

        const controller = createWebGLLifecycle({
            host,
            renderer: r.renderer,
            mode: 'three',
            onFrame: () => {},
            onDispose: () => { disposed = true; },
            env: h.env,
        });

        h.win.dispatch('pagehide');
        assert.strictEqual(controller.isDisposed, true);
        assert.strictEqual(disposed, true);
        assert.strictEqual(r.disposeCount, 1);
        assert.strictEqual(h.ioHandles[0].disconnected, true);
    });

    it('prevents duplicate registration on the same element and allows re-entry after disposal', () => {
        const h = createTestHarness();
        const r1 = createFakeRenderer();
        const r2 = createFakeRenderer();
        const host = {} as Element;

        const first = createWebGLLifecycle({
            host,
            renderer: r1.renderer,
            mode: 'three',
            onFrame: () => {},
            env: h.env,
        });

        // Duplicate call (e.g. DOMContentLoaded + astro:page-load) returns existing controller
        const duplicate = createWebGLLifecycle({
            host,
            renderer: r2.renderer,
            mode: 'three',
            onFrame: () => {},
            env: h.env,
        });

        assert.strictEqual(duplicate, first);
        assert.strictEqual(h.ioHandles.length, 1);

        // Dispose clears guard so re-entry works cleanly
        first.dispose();

        const reentered = createWebGLLifecycle({
            host,
            renderer: r2.renderer,
            mode: 'three',
            onFrame: () => {},
            env: h.env,
        });

        assert.notStrictEqual(reentered, first);
        assert.strictEqual(reentered.isRunning, true);
        assert.strictEqual(h.ioHandles.length, 2);

        reentered.dispose();
    });

    it('registerLazyWebGLMount deduplicates and cleans up pending observer on swap', () => {
        const h = createTestHarness();
        const host = {} as Element;
        let mountCalls = 0;

        const first = registerLazyWebGLMount(host, {
            rootMargin: '240px',
            env: h.env,
            onMount: () => { mountCalls += 1; },
        });
        const second = registerLazyWebGLMount(host, {
            rootMargin: '240px',
            env: h.env,
            onMount: () => { mountCalls += 1; },
        });

        assert.ok(first !== null);
        assert.strictEqual(second, null);
        assert.strictEqual(h.ioHandles.length, 1);

        // Swap before intersection disconnects observer and allows fresh mount later
        h.doc.dispatch('astro:before-swap');
        assert.strictEqual(h.ioHandles[0].disconnected, true);
        assert.strictEqual(mountCalls, 0);

        const afterSwap = registerLazyWebGLMount(host, {
            rootMargin: '240px',
            env: h.env,
            onMount: () => { mountCalls += 1; },
        });
        assert.ok(afterSwap !== null);
        h.ioHandles[1].trigger(true);
        assert.strictEqual(mountCalls, 1);
    });

    it('supports keepObserver handoff and immediateFirstFrame for single-observer RAF widgets', () => {
        const h = createTestHarness();
        const r = createFakeRenderer();
        const host = {} as Element;
        let frameCount = 0;
        let controller: ReturnType<typeof createWebGLLifecycle> | null = null;

        registerLazyWebGLMount(host, {
            threshold: 0.05,
            keepObserver: true,
            env: h.env,
            onMount: (_signal, lazy) => {
                const sharedObserver = lazy.takeObserver((visible) => {
                    controller?.setVisible(visible);
                });
                controller = createWebGLLifecycle({
                    host,
                    renderer: r.renderer,
                    mode: 'raf',
                    immediateFirstFrame: true,
                    observeIntersection: !sharedObserver,
                    onFrame: () => {
                        frameCount += 1;
                    },
                    env: h.env,
                });
                if (sharedObserver) {
                    controller.trackObserver(sharedObserver);
                }
            },
        });

        assert.strictEqual(h.ioHandles.length, 1);
        h.ioHandles[0].trigger(true);

        assert.strictEqual(h.ioHandles.length, 1, 'reuses the single IntersectionObserver');
        assert.strictEqual(frameCount, 1, 'renders initial frame immediately');
        assert.strictEqual(h.rafQueue.size, 1);

        h.flushRaf();
        assert.strictEqual(frameCount, 2);

        // Scroll off-screen pauses via the handed-off observer
        h.ioHandles[0].trigger(false);
        assert.strictEqual(h.rafQueue.size, 0);
        assert.strictEqual(h.cancelledRafIds.length, 1);

        // Scroll back into view resumes without double-rendering synchronously
        h.ioHandles[0].trigger(true);
        assert.strictEqual(frameCount, 2);
        assert.strictEqual(h.rafQueue.size, 1);

        // Disposal disconnects the handed-off observer
        h.doc.dispatch('astro:before-swap');
        assert.strictEqual(h.ioHandles[0].disconnected, true);
        assert.strictEqual(h.rafQueue.size, 0);
    });
});

describe('WebGL component migration regressions', () => {
    const srcDir = fileURLToPath(new URL('..', import.meta.url));

    const targets = [
        { label: 'HeroConstellation.astro', relPath: 'components/HeroConstellation.astro', importPattern: /from ['"]\.\.\/lib\/webgl-lifecycle['"]/ },
        { label: 'widgets/hero-knot.ts', relPath: 'lib/widgets/hero-knot.ts', importPattern: /from ['"]\.\.\/webgl-lifecycle['"]/ },
        { label: 'widgets/section-eggs.ts', relPath: 'lib/widgets/section-eggs.ts', importPattern: /from ['"]\.\.\/webgl-lifecycle['"]/ },
        { label: 'widgets/hero-prism.ts', relPath: 'lib/widgets/hero-prism.ts', importPattern: /from ['"]\.\.\/webgl-lifecycle['"]/ },
    ];

    for (const target of targets) {
        it(`${target.label} uses webgl-lifecycle and avoids early-return animation loops`, () => {
            const source = readFileSync(join(srcDir, target.relPath), 'utf8');
            assert.match(source, target.importPattern);
            assert.match(source, /createWebGLLifecycle\(/);
            assert.doesNotMatch(source, /if\s*\(\s*!visible\s*\|\|\s*document\.hidden\s*\)\s*return;/);
            assert.doesNotMatch(source, /renderer\.setAnimationLoop\(/);
        });
    }

    it('HeroConstellation and HeroPrism do not poll window.scrollY or window.innerHeight per frame', () => {
        for (const relPath of ['components/HeroConstellation.astro', 'lib/widgets/hero-prism.ts']) {
            const source = readFileSync(join(srcDir, relPath), 'utf8');
            const frameIdx = source.indexOf('onFrame:');
            assert.ok(frameIdx !== -1, `${relPath} defines onFrame`);
            const disposeIdx = source.indexOf('onDispose:', frameIdx);
            const onFrameBody = source.slice(frameIdx, disposeIdx);
            assert.doesNotMatch(onFrameBody, /window\.scrollY/);
            assert.doesNotMatch(onFrameBody, /window\.innerHeight/);
        }
    });

    it('SectionEggs uses RAF lifecycle mode and binds window listeners to controller.signal', () => {
        const source = readFileSync(join(srcDir, 'lib/widgets/section-eggs.ts'), 'utf8');
        assert.match(source, /mode:\s*'raf'/);
        assert.doesNotMatch(source, /requestAnimationFrame\(/);
        assert.match(source, /mousemove.*signal:\s*controller\.signal/);
        assert.match(source, /resize.*signal:\s*controller\.signal/);
    });
});
