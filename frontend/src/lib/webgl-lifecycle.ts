export interface DisposableLike {
    dispose(): void;
}

export interface ObserverLike {
    disconnect(): void;
}

export interface WebGLLoopRenderer extends DisposableLike {
    setAnimationLoop?: (callback: ((time: number) => void) | null) => void;
}

export interface DisposableScene {
    traverse(callback: (object: unknown) => void): void;
    environment?: unknown;
    background?: unknown;
}

export interface WebGLViewportState {
    scrollY: number;
    innerHeight: number;
    innerWidth: number;
}

export interface WebGLFrameState extends WebGLViewportState {
    elapsed: number;
    delta: number;
}

export interface EventTargetLike {
    addEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions,
    ): void;
    removeEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | EventListenerOptions,
    ): void;
}

export interface WindowLike extends EventTargetLike {
    scrollY?: number;
    innerHeight?: number;
    innerWidth?: number;
}

export interface DocumentLike extends EventTargetLike {
    hidden: boolean;
}

export interface IntersectionObserverEntryLike {
    isIntersecting: boolean;
}

export interface IntersectionObserverInstanceLike extends ObserverLike {
    observe(target: Element): void;
}

export type IntersectionObserverCtor = new (
    callback: (
        entries: IntersectionObserverEntryLike[],
        observer: IntersectionObserverInstanceLike,
    ) => void,
    options?: IntersectionObserverInit,
) => IntersectionObserverInstanceLike;

export interface WebGLLifecycleEnv {
    window?: WindowLike;
    document?: DocumentLike;
    IntersectionObserver?: IntersectionObserverCtor;
    requestAnimationFrame?: (callback: FrameRequestCallback) => number;
    cancelAnimationFrame?: (handle: number) => void;
    now?: () => number;
}

export interface WebGLLifecycleOptions {
    host: Element;
    guardElement?: Element;
    renderer?: WebGLLoopRenderer | null;
    scene?: DisposableScene | null;
    mode?: 'three' | 'raf';
    initialVisible?: boolean;
    immediateFirstFrame?: boolean;
    observeIntersection?: boolean;
    intersectionOptions?: IntersectionObserverInit;
    trackScroll?: boolean;
    onFrame: (frame: WebGLFrameState) => void;
    onDispose?: () => void;
    env?: WebGLLifecycleEnv;
}

export interface WebGLLifecycleController {
    readonly signal: AbortSignal;
    readonly viewport: Readonly<WebGLViewportState>;
    readonly isRunning: boolean;
    readonly isDisposed: boolean;
    readonly elapsed: number;
    setVisible(visible: boolean): void;
    trackObserver(observer: ObserverLike | null | undefined): void;
    trackDisposable(resource: DisposableLike | null | undefined): void;
    dispose(): void;
}

export interface LazyWebGLMountContext {
    takeObserver(onVisibilityChange: (visible: boolean) => void): ObserverLike | null;
}

export interface LazyWebGLMountOptions {
    rootMargin?: string;
    threshold?: number | number[];
    observeElement?: Element;
    keepObserver?: boolean;
    env?: WebGLLifecycleEnv;
    onMount: (signal: AbortSignal, context: LazyWebGLMountContext) => void | Promise<void>;
}

const activeControllers = new WeakMap<Element, WebGLLifecycleController>();
const activeLazyMounts = new WeakMap<Element, () => void>();

function isDisposable(value: unknown): value is DisposableLike {
    return (
        typeof value === 'object' &&
        value !== null &&
        typeof (value as { dispose?: unknown }).dispose === 'function'
    );
}

function disposeMaterial(material: unknown, seen: Set<unknown>): void {
    if (!material || typeof material !== 'object' || seen.has(material)) return;
    seen.add(material);

    for (const [key, value] of Object.entries(material as Record<string, unknown>)) {
        if (!value || typeof value !== 'object' || seen.has(value)) continue;
        const maybeTexture = value as { isTexture?: unknown; dispose?: unknown };
        if (
            typeof maybeTexture.dispose === 'function' &&
            (maybeTexture.isTexture === true || key === 'map' || key.endsWith('Map'))
        ) {
            seen.add(value);
            maybeTexture.dispose();
        }
    }

    if (isDisposable(material)) {
        material.dispose();
    }
}

export function disposeThreeScene(
    scene: DisposableScene | null | undefined,
    seen: Set<unknown> = new Set<unknown>(),
): void {
    if (!scene || typeof scene.traverse !== 'function') return;

    scene.traverse((obj) => {
        if (!obj || typeof obj !== 'object') return;
        const node = obj as { geometry?: unknown; material?: unknown };

        if (isDisposable(node.geometry) && !seen.has(node.geometry)) {
            seen.add(node.geometry);
            node.geometry.dispose();
        }

        if (Array.isArray(node.material)) {
            for (const mat of node.material) {
                disposeMaterial(mat, seen);
            }
        } else if (node.material) {
            disposeMaterial(node.material, seen);
        }
    });

    if (isDisposable(scene.environment) && !seen.has(scene.environment)) {
        seen.add(scene.environment);
        scene.environment.dispose();
    }

    if (isDisposable(scene.background) && !seen.has(scene.background)) {
        seen.add(scene.background);
        scene.background.dispose();
    }
}

function resolveEnv(env?: WebGLLifecycleEnv) {
    const win: WindowLike | undefined =
        env?.window ?? (typeof window !== 'undefined' ? (window as unknown as WindowLike) : undefined);
    const doc: DocumentLike | undefined =
        env?.document ?? (typeof document !== 'undefined' ? (document as unknown as DocumentLike) : undefined);
    const IOCtor: IntersectionObserverCtor | undefined =
        env?.IntersectionObserver ??
        (typeof IntersectionObserver !== 'undefined'
            ? (IntersectionObserver as unknown as IntersectionObserverCtor)
            : undefined);
    const raf: ((cb: FrameRequestCallback) => number) | undefined =
        env?.requestAnimationFrame ??
        (typeof requestAnimationFrame !== 'undefined' ? (cb) => requestAnimationFrame(cb) : undefined);
    const caf: ((id: number) => void) | undefined =
        env?.cancelAnimationFrame ??
        (typeof cancelAnimationFrame !== 'undefined' ? (id) => cancelAnimationFrame(id) : undefined);
    const now: () => number =
        env?.now ??
        (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));

    return { win, doc, IOCtor, raf, caf, now };
}

export function releaseWebGLMountGuard(element: Element): void {
    const cancelPending = activeLazyMounts.get(element);
    if (cancelPending) {
        activeLazyMounts.delete(element);
        cancelPending();
    }
}

export function registerLazyWebGLMount(
    guardElement: Element,
    options: LazyWebGLMountOptions,
): (() => void) | null {
    if (activeControllers.has(guardElement) || activeLazyMounts.has(guardElement)) {
        return null;
    }

    const { win, doc, IOCtor } = resolveEnv(options.env);
    const abortController = new AbortController();
    const { signal } = abortController;
    let observer: IntersectionObserverInstanceLike | null = null;
    let observerHandedOff = false;
    let visibilityListener: ((visible: boolean) => void) | null = null;
    let triggered = false;
    let cancelled = false;

    const cleanupPending = () => {
        if (cancelled) return;
        cancelled = true;
        if (observer && !observerHandedOff) {
            observer.disconnect();
            observer = null;
        }
        abortController.abort();
        if (activeLazyMounts.get(guardElement) === cleanupPending) {
            activeLazyMounts.delete(guardElement);
        }
    };

    activeLazyMounts.set(guardElement, cleanupPending);

    doc?.addEventListener('astro:before-swap', cleanupPending, { once: true, signal });
    win?.addEventListener('pagehide', cleanupPending, { once: true, signal });

    const context: LazyWebGLMountContext = {
        takeObserver(onVisibilityChange) {
            if (!observer || observerHandedOff) return null;
            observerHandedOff = true;
            visibilityListener = onVisibilityChange;
            return observer;
        },
    };

    const triggerMount = () => {
        if (triggered || cancelled || signal.aborted) return;
        triggered = true;
        if (observer && !options.keepObserver) {
            observer.disconnect();
            observer = null;
        }
        void Promise.resolve(options.onMount(signal, context)).catch(() => {
            if (!activeControllers.has(guardElement)) {
                cleanupPending();
            }
        });
    };

    const target = options.observeElement ?? guardElement;
    if (IOCtor) {
        const ioOptions: IntersectionObserverInit = {};
        if (options.rootMargin !== undefined) ioOptions.rootMargin = options.rootMargin;
        if (options.threshold !== undefined) ioOptions.threshold = options.threshold;
        observer = new IOCtor((entries) => {
            for (const entry of entries) {
                if (entry.isIntersecting && !triggered) {
                    triggerMount();
                }
                if (visibilityListener) {
                    visibilityListener(entry.isIntersecting);
                }
            }
        }, ioOptions);
        observer.observe(target);
    } else {
        triggerMount();
    }

    return cleanupPending;
}

export function createWebGLLifecycle(options: WebGLLifecycleOptions): WebGLLifecycleController {
    const guardElement = options.guardElement ?? options.host;
    const existing = activeControllers.get(guardElement);
    if (existing && !existing.isDisposed) {
        return existing;
    }

    const { win, doc, IOCtor, raf, caf, now } = resolveEnv(options.env);
    const abortController = new AbortController();
    const { signal } = abortController;

    const observers = new Set<ObserverLike>();
    const disposables = new Set<DisposableLike>();

    const mode: 'three' | 'raf' =
        options.mode ?? (typeof options.renderer?.setAnimationLoop === 'function' ? 'three' : 'raf');

    const viewport: WebGLViewportState = {
        scrollY: win?.scrollY ?? 0,
        innerHeight: Math.max(1, win?.innerHeight ?? 1),
        innerWidth: Math.max(1, win?.innerWidth ?? 1),
    };

    let isIntersecting = options.initialVisible ?? true;
    let isRunning = false;
    let isDisposed = false;
    let hasRenderedFirstFrame = false;
    let elapsed = 0;
    let lastTickMs: number | null = null;
    let rafId: number | null = null;

    const updateScroll = () => {
        viewport.scrollY = win?.scrollY ?? 0;
    };

    const updateViewport = () => {
        viewport.scrollY = win?.scrollY ?? 0;
        viewport.innerHeight = Math.max(1, win?.innerHeight ?? 1);
        viewport.innerWidth = Math.max(1, win?.innerWidth ?? 1);
    };

    if (options.trackScroll && win) {
        win.addEventListener('scroll', updateScroll, { passive: true, signal });
        win.addEventListener('resize', updateViewport, { passive: true, signal });
    }

    const runFrame = () => {
        if (!isRunning || isDisposed) return;
        const currentMs = now();
        const delta = lastTickMs === null ? 0 : Math.max(0, (currentMs - lastTickMs) / 1000);
        lastTickMs = currentMs;
        elapsed += delta;

        options.onFrame({
            elapsed,
            delta,
            scrollY: viewport.scrollY,
            innerHeight: viewport.innerHeight,
            innerWidth: viewport.innerWidth,
        });
    };

    const rafTick = () => {
        rafId = null;
        if (!isRunning || isDisposed) return;
        runFrame();
        if (isRunning && !isDisposed && raf) {
            rafId = raf(rafTick);
        }
    };

    const startLoop = () => {
        if (isRunning || isDisposed) return;
        isRunning = true;
        lastTickMs = null;

        if (mode === 'three' && typeof options.renderer?.setAnimationLoop === 'function') {
            options.renderer.setAnimationLoop(runFrame);
        } else if (raf) {
            if (options.immediateFirstFrame && !hasRenderedFirstFrame) {
                hasRenderedFirstFrame = true;
                runFrame();
            }
            if (isRunning && !isDisposed) {
                rafId = raf(rafTick);
            }
        }
    };

    const stopLoop = () => {
        if (!isRunning && rafId === null) return;
        isRunning = false;
        lastTickMs = null;

        if (mode === 'three' && typeof options.renderer?.setAnimationLoop === 'function') {
            options.renderer.setAnimationLoop(null);
        }
        if (rafId !== null && caf) {
            caf(rafId);
            rafId = null;
        }
    };

    const syncVisibility = () => {
        if (isDisposed) return;
        const hidden = doc?.hidden ?? false;
        if (isIntersecting && !hidden) {
            startLoop();
        } else {
            stopLoop();
        }
    };

    if (IOCtor && options.observeIntersection !== false) {
        const io = new IOCtor((entries) => {
            for (const entry of entries) {
                isIntersecting = entry.isIntersecting;
            }
            syncVisibility();
        }, options.intersectionOptions);
        io.observe(options.host);
        observers.add(io);
    }

    const dispose = () => {
        if (isDisposed) return;
        isDisposed = true;

        stopLoop();

        for (const observer of observers) {
            observer.disconnect();
        }
        observers.clear();

        abortController.abort();

        const seen = new Set<unknown>();
        disposeThreeScene(options.scene, seen);

        for (const resource of disposables) {
            if (isDisposable(resource) && !seen.has(resource)) {
                seen.add(resource);
                resource.dispose();
            }
        }
        disposables.clear();

        if (isDisposable(options.renderer) && !seen.has(options.renderer)) {
            seen.add(options.renderer);
            options.renderer.dispose();
        }

        if (activeControllers.get(guardElement) === controller) {
            activeControllers.delete(guardElement);
        }
        releaseWebGLMountGuard(guardElement);

        options.onDispose?.();
    };

    doc?.addEventListener('visibilitychange', syncVisibility, { signal });
    doc?.addEventListener('astro:before-swap', dispose, { once: true, signal });
    win?.addEventListener('pagehide', dispose, { once: true, signal });

    const controller: WebGLLifecycleController = {
        get signal() {
            return signal;
        },
        get viewport() {
            return viewport;
        },
        get isRunning() {
            return isRunning;
        },
        get isDisposed() {
            return isDisposed;
        },
        get elapsed() {
            return elapsed;
        },
        setVisible(visible: boolean) {
            isIntersecting = visible;
            syncVisibility();
        },
        trackObserver(observer) {
            if (!observer) return;
            if (isDisposed) {
                observer.disconnect();
                return;
            }
            observers.add(observer);
        },
        trackDisposable(resource) {
            if (!resource) return;
            if (isDisposed) {
                if (isDisposable(resource)) {
                    resource.dispose();
                }
                return;
            }
            disposables.add(resource);
        },
        dispose,
    };

    activeControllers.set(guardElement, controller);
    releaseWebGLMountGuard(guardElement);
    syncVisibility();

    return controller;
}
