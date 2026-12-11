/**
 * Shared pointer geometry helper with cached DOMRect tracking and rAF batching.
 *
 * Eliminates forced synchronous layouts during pointer movement by caching each
 * element's DOMRect on pointerenter / first read, invalidating on passive
 * scroll/resize events and ResizeObserver callbacks, and coalescing style or
 * target writes to at most one requestAnimationFrame tick per display refresh.
 */

export interface RectLike {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}

export interface PointerEventLike {
    readonly clientX: number;
    readonly clientY: number;
}

export interface ListenerOptionsLike {
    passive?: boolean;
    capture?: boolean;
}

export interface PointerEventTargetLike {
    addEventListener(
        type: string,
        listener: (event: unknown) => void,
        options?: boolean | ListenerOptionsLike
    ): void;
    removeEventListener(
        type: string,
        listener: (event: unknown) => void,
        options?: boolean | ListenerOptionsLike
    ): void;
}

export interface PointerElementLike extends PointerEventTargetLike {
    getBoundingClientRect(): RectLike;
}

export interface ResizeObserverLike {
    observe(target: unknown): void;
    disconnect(): void;
}

export type ResizeObserverConstructorLike = new (
    callback: () => void
) => ResizeObserverLike;

export interface PointerGeometryEnv {
    readonly window?: PointerEventTargetLike | null;
    readonly requestAnimationFrame?: (callback: FrameRequestCallback) => number;
    readonly cancelAnimationFrame?: (id: number) => void;
    readonly ResizeObserver?: ResizeObserverConstructorLike | null;
}

export interface PointerFrameSample {
    readonly clientX: number;
    readonly clientY: number;
    readonly x: number;
    readonly y: number;
    readonly rect: RectLike;
}

export interface RectCache {
    /** Return the cached rect, measuring only if unprimed or dirty. */
    get(): RectLike;
    /** Force an immediate measurement and cache the result. */
    prime(): RectLike;
    /** Mark the cached rect dirty so the next get() re-measures. */
    invalidate(): void;
    /** Detach all invalidation listeners and observers. */
    dispose(): void;
}

export interface TrackPointerGeometryOptions {
    /** Called at most once per animation frame with the latest pointer offset. */
    onFrame: (sample: PointerFrameSample) => void;
    /** Optional callback invoked on pointerenter after priming the rect cache. */
    onEnter?: () => void;
    /** Optional callback invoked on pointerleave after cancelling any pending frame. */
    onLeave?: () => void;
    /** Event target for pointermove (defaults to element; pass window for global tracking). */
    eventTarget?: PointerEventTargetLike;
    /** Whether to bind pointerenter/pointerleave on element (defaults to eventTarget === element). */
    listenEnterLeave?: boolean;
    /** Optional environment overrides for deterministic unit testing. */
    env?: PointerGeometryEnv;
}

interface InvalidationHub {
    readonly listeners: Set<() => void>;
    readonly notify: () => void;
}

const invalidationHubs = new WeakMap<PointerEventTargetLike, InvalidationHub>();

function subscribeInvalidation(
    win: PointerEventTargetLike | null | undefined,
    invalidate: () => void
): () => void {
    if (!win) return () => {};

    let hub = invalidationHubs.get(win);
    if (!hub) {
        const listeners = new Set<() => void>();
        const notify = () => {
            listeners.forEach((fn) => fn());
        };
        hub = { listeners, notify };
        invalidationHubs.set(win, hub);
    }

    if (hub.listeners.size === 0) {
        win.addEventListener('scroll', hub.notify, { passive: true, capture: true });
        win.addEventListener('resize', hub.notify, { passive: true });
    }
    hub.listeners.add(invalidate);

    let active = true;
    return () => {
        if (!active) return;
        active = false;
        hub.listeners.delete(invalidate);
        if (hub.listeners.size === 0) {
            win.removeEventListener('scroll', hub.notify, { capture: true });
            win.removeEventListener('resize', hub.notify);
        }
    };
}

function resolveWindow(env?: PointerGeometryEnv): PointerEventTargetLike | null {
    if (env && 'window' in env) return env.window ?? null;
    return typeof window !== 'undefined' ? (window as unknown as PointerEventTargetLike) : null;
}

function resolveResizeObserver(env?: PointerGeometryEnv): ResizeObserverConstructorLike | null {
    if (env && 'ResizeObserver' in env) return env.ResizeObserver ?? null;
    return typeof ResizeObserver !== 'undefined'
        ? (ResizeObserver as unknown as ResizeObserverConstructorLike)
        : null;
}

function resolveRaf(env?: PointerGeometryEnv): {
    request: (callback: FrameRequestCallback) => number;
    cancel: (id: number) => void;
} {
    const request =
        env?.requestAnimationFrame ??
        (typeof requestAnimationFrame !== 'undefined'
            ? (cb: FrameRequestCallback) => requestAnimationFrame(cb)
            : (cb: FrameRequestCallback) => Number(setTimeout(() => cb(Date.now()), 16)));
    const cancel =
        env?.cancelAnimationFrame ??
        (typeof cancelAnimationFrame !== 'undefined'
            ? (id: number) => cancelAnimationFrame(id)
            : (id: number) => clearTimeout(id));
    return { request, cancel };
}

/**
 * Create a cached DOMRect tracker for an element.
 *
 * Reads getBoundingClientRect() lazily on first get() or prime(), and marks
 * the cache dirty on passive window scroll/resize events or ResizeObserver
 * notifications for the element.
 */
export function createRectCache(
    element: PointerElementLike,
    env?: PointerGeometryEnv
): RectCache {
    let cachedRect: RectLike | null = null;
    let dirty = true;
    let disposed = false;

    const invalidate = () => {
        dirty = true;
    };

    const unsubscribeWindow = subscribeInvalidation(resolveWindow(env), invalidate);

    let resizeObserver: ResizeObserverLike | null = null;
    const ResizeObserverCtor = resolveResizeObserver(env);
    if (ResizeObserverCtor) {
        try {
            resizeObserver = new ResizeObserverCtor(invalidate);
            resizeObserver.observe(element);
        } catch {
            resizeObserver = null;
        }
    }

    return {
        get(): RectLike {
            if (dirty || !cachedRect) {
                cachedRect = element.getBoundingClientRect();
                dirty = false;
            }
            return cachedRect;
        },
        prime(): RectLike {
            cachedRect = element.getBoundingClientRect();
            dirty = false;
            return cachedRect;
        },
        invalidate,
        dispose(): void {
            if (disposed) return;
            disposed = true;
            unsubscribeWindow();
            resizeObserver?.disconnect();
            resizeObserver = null;
            cachedRect = null;
            dirty = true;
        },
    };
}

/**
 * Attach passive pointer tracking with cached DOMRect geometry and rAF write
 * coalescing to an element.
 *
 * Returns a dispose function that cancels any pending frame, removes all
 * listeners, and disconnects observers.
 */
export function trackPointerGeometry(
    element: PointerElementLike,
    options: TrackPointerGeometryOptions
): () => void {
    const { onFrame, onEnter, onLeave, env } = options;
    const moveTarget = options.eventTarget ?? element;
    const listenEnterLeave = options.listenEnterLeave ?? moveTarget === element;
    const { request: requestFrame, cancel: cancelFrame } = resolveRaf(env);
    const rectCache = createRectCache(element, env);

    let rafId: number | null = null;
    let latestClientX = 0;
    let latestClientY = 0;
    let hasPending = false;
    let disposed = false;

    const cancelPendingFrame = () => {
        if (rafId !== null) {
            cancelFrame(rafId);
            rafId = null;
        }
        hasPending = false;
    };

    const flush = () => {
        rafId = null;
        if (disposed || !hasPending) return;
        hasPending = false;
        const rect = rectCache.get();
        onFrame({
            clientX: latestClientX,
            clientY: latestClientY,
            x: latestClientX - rect.left,
            y: latestClientY - rect.top,
            rect,
        });
    };

    const handleEnter = () => {
        if (disposed) return;
        rectCache.prime();
        onEnter?.();
    };

    const handleMove = (rawEvent: unknown) => {
        if (disposed) return;
        const event = rawEvent as PointerEventLike;
        latestClientX = event.clientX;
        latestClientY = event.clientY;
        hasPending = true;
        if (rafId === null) {
            rafId = requestFrame(flush);
        }
    };

    const handleLeave = () => {
        if (disposed) return;
        cancelPendingFrame();
        onLeave?.();
    };

    moveTarget.addEventListener('pointermove', handleMove, { passive: true });
    if (listenEnterLeave) {
        element.addEventListener('pointerenter', handleEnter, { passive: true });
        element.addEventListener('pointerleave', handleLeave, { passive: true });
    }

    return () => {
        if (disposed) return;
        disposed = true;
        cancelPendingFrame();
        moveTarget.removeEventListener('pointermove', handleMove);
        if (listenEnterLeave) {
            element.removeEventListener('pointerenter', handleEnter);
            element.removeEventListener('pointerleave', handleLeave);
        }
        rectCache.dispose();
    };
}

interface LayoutDisposerStore {
    readonly spot: Map<HTMLElement, () => void>;
    readonly magnet: Map<HTMLElement, () => void>;
}

const layoutStores = new WeakMap<Document, LayoutDisposerStore>();

function getLayoutStore(doc: Document): LayoutDisposerStore {
    let store = layoutStores.get(doc);
    if (!store) {
        store = {
            spot: new Map<HTMLElement, () => void>(),
            magnet: new Map<HTMLElement, () => void>(),
        };
        layoutStores.set(doc, store);
    }
    return store;
}

function pruneDisconnected(map: Map<HTMLElement, () => void>): void {
    for (const [el, dispose] of map.entries()) {
        if (!el.isConnected) {
            dispose();
            map.delete(el);
        }
    }
}

/**
 * Dispose all layout-level `.spot-card` and `[data-magnet]` pointer trackers
 * bound on the given document.
 */
export function disposeLayoutPointerEffects(doc: Document = document): void {
    const store = layoutStores.get(doc);
    if (!store) return;
    for (const dispose of store.spot.values()) dispose();
    store.spot.clear();
    for (const dispose of store.magnet.values()) dispose();
    store.magnet.clear();
}

/**
 * Bind `.spot-card` cursor spotlights and `[data-magnet]` magnetic controls
 * using cached pointer geometry and rAF batching. Safe to call on initial load
 * and `astro:page-load` without duplicating listeners.
 */
export function initLayoutPointerEffects(
    doc: Document = document,
    win: Window = window
): () => void {
    const store = getLayoutStore(doc);
    pruneDisconnected(store.spot);
    pruneDisconnected(store.magnet);

    const reduceMotion = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finePointer = win.matchMedia('(pointer: fine)').matches;

    if (!finePointer || reduceMotion) {
        disposeLayoutPointerEffects(doc);
        return () => disposeLayoutPointerEffects(doc);
    }

    doc.querySelectorAll('.spot-card').forEach((node) => {
        if (!(node instanceof HTMLElement)) return;
        if (store.spot.has(node)) return;
        node.setAttribute('data-spot', 'true');
        const dispose = trackPointerGeometry(node, {
            onFrame({ x, y }) {
                node.style.setProperty('--mx', `${x}px`);
                node.style.setProperty('--my', `${y}px`);
            },
        });
        store.spot.set(node, dispose);
    });

    doc.querySelectorAll('[data-magnet]').forEach((node) => {
        if (!(node instanceof HTMLElement)) return;
        if (store.magnet.has(node)) return;
        node.setAttribute('data-magnet-done', 'true');
        const parsed = parseFloat(node.getAttribute('data-magnet') || '0.25');
        const strength = Number.isFinite(parsed) ? parsed : 0.25;
        const dispose = trackPointerGeometry(node, {
            onFrame({ x, y, rect }) {
                const dx = x - rect.width / 2;
                const dy = y - rect.height / 2;
                node.style.transform = `translate(${(dx * strength).toFixed(1)}px, ${(dy * strength).toFixed(1)}px)`;
            },
            onLeave() {
                node.style.transform = '';
            },
        });
        store.magnet.set(node, dispose);
    });

    return () => disposeLayoutPointerEffects(doc);
}
