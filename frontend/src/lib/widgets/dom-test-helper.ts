import { Window as HappyWindow } from 'happy-dom';

export interface DomTestOptions {
    url?: string;
    html?: string;
    reducedMotion?: boolean;
    pointerFine?: boolean;
    colorSchemeDark?: boolean;
}

export interface FakeIOEntry {
    target: Element;
    isIntersecting: boolean;
}

export interface FakeIOInstance {
    callback: (entries: FakeIOEntry[], observer: FakeIOInstance) => void;
    options?: IntersectionObserverInit;
    observed: Set<Element>;
    disconnected: boolean;
    observe(target: Element): void;
    unobserve(target: Element): void;
    disconnect(): void;
}

export interface IntersectionObserverController {
    instances: FakeIOInstance[];
    trigger(target: Element, isIntersecting: boolean): void;
    triggerAll(isIntersecting: boolean): void;
}

export interface FakeROInstance {
    callback: () => void;
    observed: Set<Element>;
    disconnected: boolean;
    observe(target: Element): void;
    unobserve(target: Element): void;
    disconnect(): void;
}

export interface ResizeObserverController {
    instances: FakeROInstance[];
    triggerAll(): void;
}

export interface RafController {
    pending(): number;
    flushNext(timestamp?: number): boolean;
    flushAll(timestamp?: number): number;
}

export interface DomTestEnv {
    window: HappyWindow;
    document: Document;
    setMediaQuery(query: string, matches: boolean): void;
    dispatchPageLoad(): void;
    installIntersectionObserver(): IntersectionObserverController;
    installResizeObserver(): ResizeObserverController;
    installRafQueue(): RafController;
    stubFetch(impl: typeof fetch): void;
    cleanup(): Promise<void>;
}

const GLOBAL_KEYS = [
    'window',
    'document',
    'navigator',
    'localStorage',
    'HTMLElement',
    'HTMLButtonElement',
    'HTMLInputElement',
    'HTMLFormElement',
    'HTMLCanvasElement',
    'Element',
    'Node',
    'Event',
    'CustomEvent',
    'KeyboardEvent',
    'MouseEvent',
    'FocusEvent',
    'MutationObserver',
    'IntersectionObserver',
    'ResizeObserver',
    'getComputedStyle',
    'matchMedia',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'CSS',
    'fetch',
    'IS_REACT_ACT_ENVIRONMENT',
] as const;

function cssEscapePolyfill(value: string): string {
    return String(value).replace(/([^\w-])/g, '\\$1');
}

export function setupDom(options: DomTestOptions = {}): DomTestEnv {
    const win = new HappyWindow({ url: options.url ?? 'http://localhost:4321/' });
    const g = globalThis as Record<string, unknown>;
    const saved = new Map<string, PropertyDescriptor | undefined>();

    for (const key of GLOBAL_KEYS) {
        saved.set(key, Object.getOwnPropertyDescriptor(g, key));
    }

    const setGlobal = (key: string, value: unknown) => {
        Object.defineProperty(g, key, {
            value,
            configurable: true,
            writable: true,
            enumerable: true,
        });
    };

    const mediaMatches = new Map<string, boolean>([
        ['(prefers-reduced-motion: reduce)', options.reducedMotion ?? false],
        ['(pointer: fine)', options.pointerFine ?? true],
        ['(prefers-color-scheme: dark)', options.colorSchemeDark ?? false],
    ]);

    const matchMediaImpl = (query: string): MediaQueryList => {
        const matches = mediaMatches.get(query) ?? false;
        return {
            matches,
            media: query,
            onchange: null,
            addListener: () => {},
            removeListener: () => {},
            addEventListener: () => {},
            removeEventListener: () => {},
            dispatchEvent: () => false,
        } as MediaQueryList;
    };

    (win as unknown as { matchMedia: typeof matchMediaImpl }).matchMedia = matchMediaImpl;

    // Immediate rAF fallback by default; tests needing frame stepping call installRafQueue().
    let nextRafId = 1;
    const rafTimers = new Map<number, ReturnType<typeof setTimeout>>();
    const defaultRaf = (cb: FrameRequestCallback): number => {
        const id = nextRafId++;
        const timer = setTimeout(() => {
            rafTimers.delete(id);
            cb(Date.now());
        }, 0);
        rafTimers.set(id, timer);
        return id;
    };
    const defaultCancelRaf = (id: number): void => {
        const timer = rafTimers.get(id);
        if (timer) {
            clearTimeout(timer);
            rafTimers.delete(id);
        }
    };
    (win as unknown as { requestAnimationFrame: typeof defaultRaf }).requestAnimationFrame = defaultRaf;
    (win as unknown as { cancelAnimationFrame: typeof defaultCancelRaf }).cancelAnimationFrame = defaultCancelRaf;

    // Ensure CSS.escape is available in happy-dom
    const cssObj = (win as unknown as { CSS?: { escape?: (v: string) => string } }).CSS ?? {};
    if (typeof cssObj.escape !== 'function') {
        cssObj.escape = cssEscapePolyfill;
    }

    setGlobal('window', win);
    setGlobal('document', win.document);
    setGlobal('navigator', win.navigator);
    setGlobal('localStorage', win.localStorage);
    setGlobal('HTMLElement', win.HTMLElement);
    setGlobal('HTMLButtonElement', win.HTMLButtonElement);
    setGlobal('HTMLInputElement', win.HTMLInputElement);
    setGlobal('HTMLFormElement', win.HTMLFormElement);
    setGlobal('HTMLCanvasElement', win.HTMLCanvasElement);
    setGlobal('Element', win.Element);
    setGlobal('Node', win.Node);
    setGlobal('Event', win.Event);
    setGlobal('CustomEvent', win.CustomEvent);
    setGlobal('KeyboardEvent', win.KeyboardEvent);
    setGlobal('MouseEvent', win.MouseEvent);
    setGlobal('FocusEvent', win.FocusEvent);
    setGlobal('MutationObserver', win.MutationObserver);
    setGlobal('getComputedStyle', win.getComputedStyle.bind(win));
    setGlobal('matchMedia', matchMediaImpl);
    setGlobal('requestAnimationFrame', defaultRaf);
    setGlobal('cancelAnimationFrame', defaultCancelRaf);
    setGlobal('CSS', cssObj);
    setGlobal('IS_REACT_ACT_ENVIRONMENT', true);

    if (options.html !== undefined) {
        win.document.body.innerHTML = options.html;
    }

    return {
        window: win,
        document: win.document as unknown as Document,
        setMediaQuery(query: string, matches: boolean) {
            mediaMatches.set(query, matches);
        },
        dispatchPageLoad() {
            win.document.dispatchEvent(new win.Event('astro:page-load'));
        },
        installIntersectionObserver(): IntersectionObserverController {
            const instances: FakeIOInstance[] = [];
            class FakeIntersectionObserver implements FakeIOInstance {
                callback: (entries: FakeIOEntry[], observer: FakeIOInstance) => void;
                options?: IntersectionObserverInit;
                observed = new Set<Element>();
                disconnected = false;

                constructor(
                    callback: (entries: FakeIOEntry[], observer: FakeIOInstance) => void,
                    ioOptions?: IntersectionObserverInit,
                ) {
                    this.callback = callback;
                    this.options = ioOptions;
                    instances.push(this);
                }

                observe(target: Element) {
                    this.observed.add(target);
                }

                unobserve(target: Element) {
                    this.observed.delete(target);
                }

                disconnect() {
                    this.disconnected = true;
                    this.observed.clear();
                }
            }
            (win as unknown as { IntersectionObserver: typeof FakeIntersectionObserver }).IntersectionObserver =
                FakeIntersectionObserver;
            setGlobal('IntersectionObserver', FakeIntersectionObserver);
            return {
                instances,
                trigger(target: Element, isIntersecting: boolean) {
                    for (const inst of [...instances]) {
                        if (!inst.disconnected && inst.observed.has(target)) {
                            inst.callback([{ target, isIntersecting }], inst);
                        }
                    }
                },
                triggerAll(isIntersecting: boolean) {
                    for (const inst of [...instances]) {
                        if (inst.disconnected) continue;
                        const entries = [...inst.observed].map((target) => ({ target, isIntersecting }));
                        if (entries.length > 0) {
                            inst.callback(entries, inst);
                        }
                    }
                },
            };
        },
        installResizeObserver(): ResizeObserverController {
            const instances: FakeROInstance[] = [];
            class FakeResizeObserver implements FakeROInstance {
                callback: () => void;
                observed = new Set<Element>();
                disconnected = false;

                constructor(callback: () => void) {
                    this.callback = callback;
                    instances.push(this);
                }

                observe(target: Element) {
                    this.observed.add(target);
                }

                unobserve(target: Element) {
                    this.observed.delete(target);
                }

                disconnect() {
                    this.disconnected = true;
                    this.observed.clear();
                }
            }
            (win as unknown as { ResizeObserver: typeof FakeResizeObserver }).ResizeObserver = FakeResizeObserver;
            setGlobal('ResizeObserver', FakeResizeObserver);
            return {
                instances,
                triggerAll() {
                    for (const inst of [...instances]) {
                        if (!inst.disconnected) inst.callback();
                    }
                },
            };
        },
        installRafQueue(): RafController {
            const queue = new Map<number, FrameRequestCallback>();
            let idCounter = 1;
            const queuedRaf = (cb: FrameRequestCallback): number => {
                const id = idCounter++;
                queue.set(id, cb);
                return id;
            };
            const queuedCancel = (id: number): void => {
                queue.delete(id);
            };
            (win as unknown as { requestAnimationFrame: typeof queuedRaf }).requestAnimationFrame = queuedRaf;
            (win as unknown as { cancelAnimationFrame: typeof queuedCancel }).cancelAnimationFrame = queuedCancel;
            setGlobal('requestAnimationFrame', queuedRaf);
            setGlobal('cancelAnimationFrame', queuedCancel);
            return {
                pending: () => queue.size,
                flushNext(timestamp = 0): boolean {
                    const first = queue.entries().next();
                    if (first.done) return false;
                    const [id, cb] = first.value;
                    queue.delete(id);
                    cb(timestamp);
                    return true;
                },
                flushAll(timestamp = 0): number {
                    const batch = [...queue.entries()];
                    queue.clear();
                    for (const [, cb] of batch) {
                        cb(timestamp);
                    }
                    return batch.length;
                },
            };
        },
        stubFetch(impl: typeof fetch) {
            (win as unknown as { fetch: typeof fetch }).fetch = impl;
            setGlobal('fetch', impl);
        },
        async cleanup() {
            for (const timer of rafTimers.values()) {
                clearTimeout(timer);
            }
            rafTimers.clear();
            await win.happyDOM.close();
            for (const [key, desc] of saved.entries()) {
                if (desc) {
                    Object.defineProperty(g, key, desc);
                } else {
                    delete g[key];
                }
            }
        },
    };
}

export async function flushMicrotasks(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
}
