import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    createRectCache,
    trackPointerGeometry,
    type ListenerOptionsLike,
    type PointerElementLike,
    type PointerEventTargetLike,
    type PointerFrameSample,
    type PointerGeometryEnv,
    type RectLike,
    type ResizeObserverLike,
} from './pointer-geometry';

interface RegisteredListener {
    listener: (event: unknown) => void;
    options?: boolean | ListenerOptionsLike;
}

class FakeEventTarget implements PointerEventTargetLike {
    readonly listeners = new Map<string, RegisteredListener[]>();

    addEventListener(
        type: string,
        listener: (event: unknown) => void,
        options?: boolean | ListenerOptionsLike
    ): void {
        const list = this.listeners.get(type) ?? [];
        list.push({ listener, options });
        this.listeners.set(type, list);
    }

    removeEventListener(
        type: string,
        listener: (event: unknown) => void
    ): void {
        const list = this.listeners.get(type);
        if (!list) return;
        this.listeners.set(
            type,
            list.filter((entry) => entry.listener !== listener)
        );
    }

    dispatch(type: string, event: unknown = {}): void {
        const list = [...(this.listeners.get(type) ?? [])];
        for (const entry of list) {
            entry.listener(event);
        }
    }

    listenerCount(type: string): number {
        return (this.listeners.get(type) ?? []).length;
    }

    listenerOptions(type: string): Array<boolean | ListenerOptionsLike | undefined> {
        return (this.listeners.get(type) ?? []).map((entry) => entry.options);
    }
}

class FakeElement extends FakeEventTarget implements PointerElementLike {
    rect: RectLike;
    measureCount = 0;

    constructor(rect: RectLike) {
        super();
        this.rect = rect;
    }

    getBoundingClientRect(): RectLike {
        this.measureCount += 1;
        return this.rect;
    }
}

function createFakeEnv() {
    const win = new FakeEventTarget();
    let nextRafId = 1;
    const pendingRafs = new Map<number, FrameRequestCallback>();
    const cancelledRafIds: number[] = [];
    let rafScheduleCount = 0;

    const resizeObservers: Array<{
        callback: () => void;
        observed: unknown[];
        disconnected: boolean;
    }> = [];

    class FakeResizeObserver implements ResizeObserverLike {
        private readonly record: {
            callback: () => void;
            observed: unknown[];
            disconnected: boolean;
        };

        constructor(callback: () => void) {
            this.record = { callback, observed: [], disconnected: false };
            resizeObservers.push(this.record);
        }

        observe(target: unknown): void {
            this.record.observed.push(target);
        }

        disconnect(): void {
            this.record.disconnected = true;
        }
    }

    const env: PointerGeometryEnv = {
        window: win,
        requestAnimationFrame(cb: FrameRequestCallback): number {
            rafScheduleCount += 1;
            const id = nextRafId++;
            pendingRafs.set(id, cb);
            return id;
        },
        cancelAnimationFrame(id: number): void {
            cancelledRafIds.push(id);
            pendingRafs.delete(id);
        },
        ResizeObserver: FakeResizeObserver,
    };

    const flushFrame = (timestamp = 16) => {
        const batch = [...pendingRafs.entries()];
        pendingRafs.clear();
        for (const [, cb] of batch) {
            cb(timestamp);
        }
    };

    const triggerResizeObserver = () => {
        for (const ro of resizeObservers) {
            if (!ro.disconnected) ro.callback();
        }
    };

    return {
        win,
        env,
        flushFrame,
        triggerResizeObserver,
        pendingRafs,
        cancelledRafIds,
        resizeObservers,
        getRafScheduleCount: () => rafScheduleCount,
    };
}

describe('createRectCache', () => {
    it('caches getBoundingClientRect across repeated reads and invalidates on scroll, resize, and ResizeObserver', () => {
        const { win, env, triggerResizeObserver, resizeObservers } = createFakeEnv();
        const el = new FakeElement({ left: 10, top: 20, width: 200, height: 100 });
        const cache = createRectCache(el, env);

        assert.equal(el.measureCount, 0);
        assert.deepEqual(cache.get(), { left: 10, top: 20, width: 200, height: 100 });
        assert.deepEqual(cache.get(), { left: 10, top: 20, width: 200, height: 100 });
        assert.equal(el.measureCount, 1);

        // Passive scroll invalidates cached rect
        el.rect = { left: 10, top: -80, width: 200, height: 100 };
        win.dispatch('scroll');
        assert.equal(cache.get().top, -80);
        assert.equal(el.measureCount, 2);

        // Subsequent reads stay cached
        assert.equal(cache.get().top, -80);
        assert.equal(el.measureCount, 2);

        // Passive resize invalidates cached rect
        el.rect = { left: 24, top: -80, width: 260, height: 120 };
        win.dispatch('resize');
        assert.equal(cache.get().width, 260);
        assert.equal(el.measureCount, 3);

        // ResizeObserver callback invalidates cached rect
        el.rect = { left: 24, top: -80, width: 300, height: 140 };
        triggerResizeObserver();
        assert.equal(cache.get().width, 300);
        assert.equal(el.measureCount, 4);

        cache.dispose();
        assert.equal(resizeObservers[0]?.disconnected, true);
        assert.equal(win.listenerCount('scroll'), 0);
        assert.equal(win.listenerCount('resize'), 0);
    });
});

describe('trackPointerGeometry', () => {
    it('regression: never calls getBoundingClientRect on repeated pointermove without scroll or resize', () => {
        const { env, flushFrame } = createFakeEnv();
        const el = new FakeElement({ left: 100, top: 50, width: 300, height: 200 });
        const samples: PointerFrameSample[] = [];

        const dispose = trackPointerGeometry(el, {
            env,
            onFrame(sample) {
                samples.push(sample);
            },
        });

        // Initial entry primes the cache once
        el.dispatch('pointerenter');
        assert.equal(el.measureCount, 1);

        // 50 pointermove ticks across 50 frames without scroll or resize
        for (let i = 0; i < 50; i++) {
            el.dispatch('pointermove', { clientX: 110 + i, clientY: 60 + i });
            flushFrame((i + 1) * 16);
        }

        assert.equal(samples.length, 50);
        assert.equal(samples[0]?.x, 10);
        assert.equal(samples[0]?.y, 10);
        assert.equal(samples[49]?.x, 59);
        assert.equal(samples[49]?.y, 59);
        // Regression assertion: still only 1 measurement total
        assert.equal(el.measureCount, 1);

        dispose();
    });

    it('coalesces multiple pointermove events into a single rAF with the latest coordinates', () => {
        const { env, flushFrame, getRafScheduleCount } = createFakeEnv();
        const el = new FakeElement({ left: 40, top: 20, width: 200, height: 100 });
        const frames: PointerFrameSample[] = [];

        const dispose = trackPointerGeometry(el, {
            env,
            onFrame(sample) {
                frames.push(sample);
            },
        });

        el.dispatch('pointermove', { clientX: 50, clientY: 30 });
        el.dispatch('pointermove', { clientX: 80, clientY: 45 });
        el.dispatch('pointermove', { clientX: 140, clientY: 90 });

        assert.equal(getRafScheduleCount(), 1);
        assert.equal(frames.length, 0);

        flushFrame(16);

        assert.equal(frames.length, 1);
        assert.equal(frames[0]?.clientX, 140);
        assert.equal(frames[0]?.clientY, 90);
        assert.equal(frames[0]?.x, 100);
        assert.equal(frames[0]?.y, 70);
        assert.equal(el.measureCount, 1);

        dispose();
    });

    it('regression: cancels pending rAF on pointerleave so stale frames never overwrite reset state', () => {
        const { env, flushFrame, cancelledRafIds, pendingRafs } = createFakeEnv();
        const el = new FakeElement({ left: 0, top: 0, width: 200, height: 100 });

        let transform = '';
        let frameRunsAfterLeave = 0;
        let left = false;

        const dispose = trackPointerGeometry(el, {
            env,
            onFrame({ x, y }) {
                if (left) frameRunsAfterLeave += 1;
                transform = `translate(${x}px, ${y}px)`;
            },
            onLeave() {
                left = true;
                transform = '';
            },
        });

        el.dispatch('pointerenter');
        el.dispatch('pointermove', { clientX: 120, clientY: 60 });
        assert.equal(pendingRafs.size, 1);

        // Pointer leaves before the scheduled rAF fires
        el.dispatch('pointerleave');
        assert.equal(cancelledRafIds.length, 1);
        assert.equal(pendingRafs.size, 0);
        assert.equal(transform, '');

        // Even if a frame flush happens afterwards, nothing writes over reset state
        flushFrame(32);
        assert.equal(frameRunsAfterLeave, 0);
        assert.equal(transform, '');

        dispose();
    });

    it('recomputes cached rect after passive scroll or resize while hovering', () => {
        const { win, env, flushFrame } = createFakeEnv();
        const el = new FakeElement({ left: 100, top: 200, width: 200, height: 100 });
        const samples: PointerFrameSample[] = [];

        const dispose = trackPointerGeometry(el, {
            env,
            onFrame(sample) {
                samples.push(sample);
            },
        });

        el.dispatch('pointerenter');
        el.dispatch('pointermove', { clientX: 150, clientY: 250 });
        flushFrame(16);
        assert.equal(samples[0]?.x, 50);
        assert.equal(samples[0]?.y, 50);
        assert.equal(el.measureCount, 1);

        // User scrolls page by 120px while pointer stays inside element
        el.rect = { left: 100, top: 80, width: 200, height: 100 };
        win.dispatch('scroll');
        el.dispatch('pointermove', { clientX: 150, clientY: 130 });
        flushFrame(32);

        assert.equal(el.measureCount, 2);
        assert.equal(samples[1]?.x, 50);
        assert.equal(samples[1]?.y, 50);

        // User resizes viewport
        el.rect = { left: 200, top: 80, width: 200, height: 100 };
        win.dispatch('resize');
        el.dispatch('pointermove', { clientX: 250, clientY: 130 });
        flushFrame(48);

        assert.equal(el.measureCount, 3);
        assert.equal(samples[2]?.x, 50);
        assert.equal(samples[2]?.y, 50);

        dispose();
    });

    it('registers passive listeners, shares global scroll/resize listeners, and cleans up on dispose', () => {
        const { win, env } = createFakeEnv();
        const elA = new FakeElement({ left: 0, top: 0, width: 100, height: 100 });
        const elB = new FakeElement({ left: 120, top: 0, width: 100, height: 100 });

        const disposeA = trackPointerGeometry(elA, { env, onFrame() {} });
        const disposeB = trackPointerGeometry(elB, { env, onFrame() {} });

        // Both elements share one passive scroll and one passive resize listener on window
        assert.equal(win.listenerCount('scroll'), 1);
        assert.equal(win.listenerCount('resize'), 1);
        assert.deepEqual(win.listenerOptions('scroll')[0], { passive: true, capture: true });
        assert.deepEqual(win.listenerOptions('resize')[0], { passive: true });
        assert.deepEqual(elA.listenerOptions('pointermove')[0], { passive: true });

        disposeA();
        assert.equal(elA.listenerCount('pointermove'), 0);
        assert.equal(win.listenerCount('scroll'), 1);

        disposeB();
        assert.equal(elB.listenerCount('pointermove'), 0);
        assert.equal(win.listenerCount('scroll'), 0);
        assert.equal(win.listenerCount('resize'), 0);
    });

    it('supports window-level eventTarget tracking while caching element bounds', () => {
        const { win, env, flushFrame } = createFakeEnv();
        const canvas = new FakeElement({ left: 50, top: 100, width: 400, height: 200 });
        const samples: PointerFrameSample[] = [];

        const dispose = trackPointerGeometry(canvas, {
            env,
            eventTarget: win,
            onFrame(sample) {
                samples.push(sample);
            },
        });

        win.dispatch('pointermove', { clientX: 250, clientY: 200 });
        flushFrame(16);
        win.dispatch('pointermove', { clientX: 450, clientY: 300 });
        flushFrame(32);

        assert.equal(samples.length, 2);
        assert.equal(samples[0]?.x, 200);
        assert.equal(samples[0]?.y, 100);
        assert.equal(samples[1]?.x, 400);
        assert.equal(samples[1]?.y, 200);
        assert.equal(canvas.measureCount, 1);

        dispose();
        assert.equal(win.listenerCount('pointermove'), 0);
    });
});

describe('wiring across all 6 pointer handlers', () => {
    const targets = [
        '../layouts/Layout.astro',
        '../components/react/SpotlightCard.tsx',
        '../components/SectionEggs.astro',
        '../components/HeroKnot.astro',
        '../components/HeroPrism.astro',
    ];

    for (const relPath of targets) {
        it(`${relPath} imports pointer-geometry and has no direct pointer/mouse move listeners`, () => {
            const source = readFileSync(new URL(relPath, import.meta.url), 'utf8');
            assert.match(source, /pointer-geometry/);
            assert.doesNotMatch(source, /addEventListener\(\s*['"](?:pointermove|mousemove)['"]/);
            assert.doesNotMatch(source, /onMouseMove=/);
        });
    }

    it('Layout.astro keeps the FOUC theme script inline', () => {
        const layout = readFileSync(new URL('../layouts/Layout.astro', import.meta.url), 'utf8');
        assert.match(layout, /<script is:inline>[\s\S]*?data-theme/);
    });
});
