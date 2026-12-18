import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import {
    FOCUSABLE,
    closeModalById,
    closeModalRoot,
    initModalController,
    lockScroll,
    onPageReady,
    openModalById,
    openModalRoot,
    prefersReducedMotion,
    restoreFocus,
    setBackgroundInert,
    trapTab,
    unlockScroll,
} from './overlay-lifecycle';

const readSource = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

class FakeClassList {
    private readonly items = new Set<string>();

    add(name: string): void {
        this.items.add(name);
    }

    remove(name: string): void {
        this.items.delete(name);
    }

    contains(name: string): boolean {
        return this.items.has(name);
    }
}

type EventHandler = (event: FakeKeyboardEvent) => void;

class FakeKeyboardEvent {
    readonly key: string;
    readonly shiftKey: boolean;
    defaultPrevented = false;

    constructor(key: string, shiftKey = false) {
        this.key = key;
        this.shiftKey = shiftKey;
    }

    preventDefault(): void {
        this.defaultPrevented = true;
    }
}

class FakeHTMLElement {
    readonly tagName: string;
    id = '';
    hidden = false;
    isConnected = true;
    style: { overflow: string } = { overflow: '' };
    classList = new FakeClassList();
    parent: FakeHTMLElement | null = null;
    children: FakeHTMLElement[] = [];
    focusCalls: Array<FocusOptions | undefined> = [];
    visibleRects = 1;

    private readonly attrs = new Map<string, string>();
    private readonly listeners = new Map<string, EventHandler[]>();
    private readonly docRef: FakeDocument;

    constructor(tagName: string, docRef: FakeDocument) {
        this.tagName = tagName.toLowerCase();
        this.docRef = docRef;
    }

    appendChild(child: FakeHTMLElement): FakeHTMLElement {
        child.parent = this;
        this.children.push(child);
        return child;
    }

    setAttribute(name: string, value: string): void {
        this.attrs.set(name, value);
        if (name === 'id') this.id = value;
    }

    getAttribute(name: string): string | null {
        return this.attrs.has(name) ? (this.attrs.get(name) ?? null) : null;
    }

    hasAttribute(name: string): boolean {
        return this.attrs.has(name);
    }

    removeAttribute(name: string): void {
        this.attrs.delete(name);
    }

    getClientRects(): { length: number } {
        return { length: this.visibleRects };
    }

    focus(options?: FocusOptions): void {
        this.focusCalls.push(options);
        this.docRef.activeElement = this;
    }

    contains(node: FakeHTMLElement | null): boolean {
        let cur: FakeHTMLElement | null = node;
        while (cur) {
            if (cur === this) return true;
            cur = cur.parent;
        }
        return false;
    }

    matches(selector: string): boolean {
        return selector
            .split(',')
            .map((part) => part.trim())
            .some((part) => this.matchesSingle(part));
    }

    private matchesSingle(selector: string): boolean {
        if (selector === 'main') return this.tagName === 'main';
        if (selector === 'footer.site-footer') return this.tagName === 'footer' && this.classList.contains('site-footer');
        if (selector === 'nav.main-nav') return this.tagName === 'nav' && this.classList.contains('main-nav');
        if (selector === '[data-modal-state="open"]') return this.getAttribute('data-modal-state') === 'open';
        if (selector === '[data-modal-root]') return this.hasAttribute('data-modal-root');
        if (selector === '[data-modal-root]:not([data-wired])') {
            return this.hasAttribute('data-modal-root') && !this.hasAttribute('data-wired');
        }
        if (selector === '[data-modal-open]:not([data-wired])') {
            return this.hasAttribute('data-modal-open') && !this.hasAttribute('data-wired');
        }
        if (selector === '[data-modal]') return this.hasAttribute('data-modal');
        if (selector === '[data-modal-autofocus]') return this.hasAttribute('data-modal-autofocus');
        if (selector === '[data-modal-overlay]') return this.hasAttribute('data-modal-overlay');
        if (selector === '[data-modal-close]') return this.hasAttribute('data-modal-close');
        if (selector === '[data-dialog-cancel]') return this.hasAttribute('data-dialog-cancel');
        if (selector === 'a[href]') return this.tagName === 'a' && this.hasAttribute('href');
        if (selector === 'button:not([disabled])') return this.tagName === 'button' && !this.hasAttribute('disabled');
        if (selector === 'input:not([disabled])') return this.tagName === 'input' && !this.hasAttribute('disabled');
        if (selector === 'select:not([disabled])') return this.tagName === 'select' && !this.hasAttribute('disabled');
        if (selector === 'textarea:not([disabled])') return this.tagName === 'textarea' && !this.hasAttribute('disabled');
        if (selector === '[tabindex]:not([tabindex="-1"])') {
            return this.hasAttribute('tabindex') && this.getAttribute('tabindex') !== '-1';
        }
        return false;
    }

    closest(selector: string): FakeHTMLElement | null {
        if (this.matches(selector)) return this;
        return this.parent ? this.parent.closest(selector) : null;
    }

    querySelectorAll(selector: string): FakeHTMLElement[] {
        const result: FakeHTMLElement[] = [];
        const walk = (node: FakeHTMLElement) => {
            for (const child of node.children) {
                if (child.matches(selector)) result.push(child);
                walk(child);
            }
        };
        walk(this);
        return result;
    }

    querySelector(selector: string): FakeHTMLElement | null {
        return this.querySelectorAll(selector)[0] ?? null;
    }

    addEventListener(type: string, handler: EventHandler): void {
        const list = this.listeners.get(type) ?? [];
        list.push(handler);
        this.listeners.set(type, list);
    }

    dispatch(type: string, event: FakeKeyboardEvent = new FakeKeyboardEvent('')): void {
        for (const handler of this.listeners.get(type) ?? []) {
            handler(event);
        }
    }
}

class FakeDocument {
    readonly documentElement: FakeHTMLElement;
    activeElement: FakeHTMLElement | null = null;
    readyState: DocumentReadyState = 'complete';
    private readonly listeners = new Map<string, Array<() => void>>();

    constructor() {
        this.documentElement = new FakeHTMLElement('html', this);
    }

    createElement(tagName: string): FakeHTMLElement {
        return new FakeHTMLElement(tagName, this);
    }

    getElementById(id: string): FakeHTMLElement | null {
        const search = (node: FakeHTMLElement): FakeHTMLElement | null => {
            if (node.id === id) return node;
            for (const child of node.children) {
                const match = search(child);
                if (match) return match;
            }
            return null;
        };
        return search(this.documentElement);
    }

    querySelector(selector: string): FakeHTMLElement | null {
        return this.documentElement.querySelector(selector);
    }

    querySelectorAll(selector: string): FakeHTMLElement[] {
        return this.documentElement.querySelectorAll(selector);
    }

    addEventListener(type: string, handler: () => void): void {
        const list = this.listeners.get(type) ?? [];
        list.push(handler);
        this.listeners.set(type, list);
    }

    emit(type: string): void {
        for (const handler of this.listeners.get(type) ?? []) {
            handler();
        }
    }
}

interface SavedGlobals {
    document: unknown;
    window: unknown;
    HTMLElement: unknown;
    requestAnimationFrame: unknown;
}

describe('overlay-lifecycle helpers', () => {
    let saved: SavedGlobals;
    let doc: FakeDocument;
    let reducedMotion = true;
    let timers: Array<{ fn: () => void; ms: number }> = [];
    let rafQueue: Array<() => void> = [];
    let fakeWindow: {
        matchMedia: (query: string) => { matches: boolean };
        setTimeout: (fn: () => void, ms: number) => number;
        WhyKnotModal?: {
            open: (panelId: string, trigger?: Element | null) => void;
            close: (panelId: string) => void;
        };
    };

    beforeEach(() => {
        saved = {
            document: globalThis.document,
            window: globalThis.window,
            HTMLElement: globalThis.HTMLElement,
            requestAnimationFrame: globalThis.requestAnimationFrame,
        };
        doc = new FakeDocument();
        reducedMotion = true;
        timers = [];
        rafQueue = [];
        fakeWindow = {
            matchMedia: () => ({ matches: reducedMotion }),
            setTimeout: (fn: () => void, ms: number) => {
                timers.push({ fn, ms });
                return timers.length;
            },
        };

        Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'HTMLElement', { value: FakeHTMLElement, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'requestAnimationFrame', {
            value: (cb: () => void) => {
                rafQueue.push(cb);
                return rafQueue.length;
            },
            configurable: true,
            writable: true,
        });
    });

    afterEach(() => {
        Object.defineProperty(globalThis, 'document', { value: saved.document, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'window', { value: saved.window, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'HTMLElement', { value: saved.HTMLElement, configurable: true, writable: true });
        Object.defineProperty(globalThis, 'requestAnimationFrame', {
            value: saved.requestAnimationFrame,
            configurable: true,
            writable: true,
        });
    });

    describe('data-wk-locks scroll lock reference counting', () => {
        it('increments and decrements nested locks and restores overflow only on final unlock', () => {
            lockScroll();
            assert.strictEqual(doc.documentElement.getAttribute('data-wk-locks'), '1');
            assert.strictEqual(doc.documentElement.style.overflow, 'hidden');

            lockScroll();
            assert.strictEqual(doc.documentElement.getAttribute('data-wk-locks'), '2');
            assert.strictEqual(doc.documentElement.style.overflow, 'hidden');

            unlockScroll();
            assert.strictEqual(doc.documentElement.getAttribute('data-wk-locks'), '1');
            assert.strictEqual(doc.documentElement.style.overflow, 'hidden');

            unlockScroll();
            assert.strictEqual(doc.documentElement.hasAttribute('data-wk-locks'), false);
            assert.strictEqual(doc.documentElement.style.overflow, '');
        });

        it('handles unlocking safely when no lock is active', () => {
            unlockScroll();
            assert.strictEqual(doc.documentElement.hasAttribute('data-wk-locks'), false);
            assert.strictEqual(doc.documentElement.style.overflow, '');
        });
    });

    describe('trapTab focus wrapping', () => {
        it('wraps forward Tab from the last visible focusable item to the first', () => {
            const container = doc.createElement('div');
            const first = container.appendChild(doc.createElement('button'));
            const middle = container.appendChild(doc.createElement('input'));
            const hiddenBtn = container.appendChild(doc.createElement('button'));
            hiddenBtn.hidden = true;
            const zeroRectBtn = container.appendChild(doc.createElement('button'));
            zeroRectBtn.visibleRects = 0;
            const last = container.appendChild(doc.createElement('a'));
            last.setAttribute('href', '#close');

            doc.activeElement = last;
            const tabEvent = new FakeKeyboardEvent('Tab', false);
            trapTab(tabEvent as unknown as KeyboardEvent, container as unknown as HTMLElement);

            assert.strictEqual(tabEvent.defaultPrevented, true);
            assert.strictEqual(doc.activeElement, first);

            doc.activeElement = middle;
            const middleTab = new FakeKeyboardEvent('Tab', false);
            trapTab(middleTab as unknown as KeyboardEvent, container as unknown as HTMLElement);
            assert.strictEqual(middleTab.defaultPrevented, false);
        });

        it('wraps Shift+Tab from the first visible focusable item to the last', () => {
            const container = doc.createElement('div');
            const first = container.appendChild(doc.createElement('button'));
            const last = container.appendChild(doc.createElement('button'));

            doc.activeElement = first;
            const shiftTab = new FakeKeyboardEvent('Tab', true);
            trapTab(shiftTab as unknown as KeyboardEvent, container as unknown as HTMLElement);

            assert.strictEqual(shiftTab.defaultPrevented, true);
            assert.strictEqual(doc.activeElement, last);
        });

        it('focuses the container itself when no visible focusable elements exist', () => {
            const container = doc.createElement('div');
            const disabledBtn = container.appendChild(doc.createElement('button'));
            disabledBtn.setAttribute('disabled', '');

            const tabEvent = new FakeKeyboardEvent('Tab', false);
            trapTab(tabEvent as unknown as KeyboardEvent, container as unknown as HTMLElement);

            assert.strictEqual(tabEvent.defaultPrevented, true);
            assert.strictEqual(doc.activeElement, container);
            assert.deepStrictEqual(container.focusCalls[0], { preventScroll: true });
        });
    });

    describe('restoreFocus', () => {
        it('restores focus with preventScroll on a connected trigger element', () => {
            const trigger = doc.createElement('button');
            trigger.isConnected = true;

            restoreFocus(trigger as unknown as Element);

            assert.strictEqual(doc.activeElement, trigger);
            assert.deepStrictEqual(trigger.focusCalls[0], { preventScroll: true });
        });

        it('does not focus a disconnected trigger or null', () => {
            const detached = doc.createElement('button');
            detached.isConnected = false;

            restoreFocus(detached as unknown as Element);
            restoreFocus(null);
            restoreFocus(undefined);

            assert.strictEqual(detached.focusCalls.length, 0);
            assert.strictEqual(doc.activeElement, null);
        });
    });

    describe('setBackgroundInert self-containment checks', () => {
        it('skips any landmark containing the open modal and marks sibling landmarks inert', () => {
            const nav = doc.documentElement.appendChild(doc.createElement('nav'));
            nav.classList.add('main-nav');
            const main = doc.documentElement.appendChild(doc.createElement('main'));
            const footer = doc.documentElement.appendChild(doc.createElement('footer'));
            footer.classList.add('site-footer');

            const modalRoot = main.appendChild(doc.createElement('div'));
            modalRoot.setAttribute('data-modal-root', '');
            modalRoot.setAttribute('data-modal-state', 'open');

            lockScroll();
            setBackgroundInert(true);

            assert.strictEqual(main.hasAttribute('inert'), false);
            assert.strictEqual(nav.hasAttribute('inert'), true);
            assert.strictEqual(footer.hasAttribute('inert'), true);

            // While another lock remains, clearing inert must wait for all locks to release.
            lockScroll();
            unlockScroll();
            setBackgroundInert(false);
            assert.strictEqual(nav.hasAttribute('inert'), true);
            assert.strictEqual(footer.hasAttribute('inert'), true);

            // Once the last lock releases, inert is cleared from all landmarks.
            unlockScroll();
            setBackgroundInert(false);
            assert.strictEqual(nav.hasAttribute('inert'), false);
            assert.strictEqual(footer.hasAttribute('inert'), false);
        });
    });

    describe('prefersReducedMotion and onPageReady', () => {
        it('reflects the reduced-motion media query', () => {
            reducedMotion = true;
            assert.strictEqual(prefersReducedMotion(), true);
            reducedMotion = false;
            assert.strictEqual(prefersReducedMotion(), false);
        });

        it('runs immediately when parsed and again on astro:page-load, or defers until DOMContentLoaded when loading', () => {
            let calls = 0;
            doc.readyState = 'complete';
            onPageReady(() => {
                calls += 1;
            });
            assert.strictEqual(calls, 1);
            doc.emit('astro:page-load');
            assert.strictEqual(calls, 2);

            let loadingCalls = 0;
            doc.readyState = 'loading';
            onPageReady(() => {
                loadingCalls += 1;
            });
            assert.strictEqual(loadingCalls, 0);
            doc.emit('DOMContentLoaded');
            assert.strictEqual(loadingCalls, 1);
            doc.emit('astro:page-load');
            assert.strictEqual(loadingCalls, 2);
        });
    });

    describe('modal lifecycle and controller', () => {
        it('opens, autofocuses, traps Escape, and restores focus through WhyKnotModal and modal helpers', () => {
            const nav = doc.documentElement.appendChild(doc.createElement('nav'));
            nav.classList.add('main-nav');
            const main = doc.documentElement.appendChild(doc.createElement('main'));
            const trigger = main.appendChild(doc.createElement('button'));
            trigger.setAttribute('data-modal-open', 'checkout-panel');

            const root = main.appendChild(doc.createElement('div'));
            root.setAttribute('data-modal-root', '');
            root.hidden = true;
            const overlay = root.appendChild(doc.createElement('div'));
            overlay.setAttribute('data-modal-overlay', '');
            const panel = root.appendChild(doc.createElement('div'));
            panel.setAttribute('data-modal', '');
            panel.setAttribute('id', 'checkout-panel');
            const emailInput = panel.appendChild(doc.createElement('input'));
            emailInput.setAttribute('data-modal-autofocus', '');
            const cancelBtn = panel.appendChild(doc.createElement('button'));
            cancelBtn.setAttribute('data-dialog-cancel', '');

            initModalController();
            assert.ok(fakeWindow.WhyKnotModal);

            openModalById('checkout-panel', trigger as unknown as Element);
            assert.strictEqual(root.getAttribute('data-modal-state'), 'open');
            assert.strictEqual(root.hidden, false);
            assert.strictEqual(root.classList.contains('open'), true);
            assert.strictEqual(doc.activeElement, emailInput);
            assert.strictEqual(main.hasAttribute('inert'), false);
            assert.strictEqual(nav.hasAttribute('inert'), true);

            root.dispatch('keydown', new FakeKeyboardEvent('Escape'));
            assert.strictEqual(root.getAttribute('data-modal-state'), null);
            assert.strictEqual(root.hidden, true);
            assert.strictEqual(doc.activeElement, trigger);
            assert.strictEqual(nav.hasAttribute('inert'), false);

            // Verify direct openModalRoot / closeModalRoot with motion enabled uses rAF + exit timeout.
            reducedMotion = false;
            openModalRoot(root as unknown as HTMLElement, trigger as unknown as Element);
            assert.strictEqual(root.classList.contains('open'), false);
            rafQueue.forEach((cb) => cb());
            assert.strictEqual(root.classList.contains('open'), true);

            closeModalRoot(root as unknown as HTMLElement);
            assert.strictEqual(root.hidden, false);
            assert.strictEqual(timers.length, 1);
            timers[0].fn();
            assert.strictEqual(root.hidden, true);

            // closeModalById is a safe no-op when already closed.
            closeModalById('checkout-panel');
            assert.strictEqual(root.hidden, true);
        });
    });
});

describe('overlay components share one lifecycle module', () => {
    const modal = readSource('../components/Modal.astro');
    const drawerComponent = readSource('../components/Drawer.astro');
    const checkoutComponent = readSource('../components/CheckoutButton.astro');
    const drawerWidget = readSource('./widgets/drawer.ts');
    const checkoutWidget = readSource('./widgets/checkout-button.ts');

    it('exports FOCUSABLE from overlay-lifecycle.ts and removes duplicates from overlay modules', () => {
        assert.match(FOCUSABLE, /button:not\(\[disabled\]\)/);
        assert.match(modal, /from '\.\.\/lib\/overlay-lifecycle'/);
        assert.match(drawerWidget, /from '\.\.\/overlay-lifecycle'/);
        assert.match(checkoutWidget, /from '\.\.\/overlay-lifecycle'/);

        for (const src of [modal, drawerComponent, checkoutComponent, drawerWidget, checkoutWidget]) {
            assert.doesNotMatch(src, /const FOCUSABLE\s*=/);
            assert.doesNotMatch(src, /function (lockScroll|unlockScroll|trapTab|prefersReducedMotion|setBackgroundInert)\b/);
            assert.doesNotMatch(src, /const trapTab\s*=/);
            assert.doesNotMatch(
                src,
                /function (lockCheckoutScroll|unlockCheckoutScroll|checkoutPrefersReducedMotion|setCheckoutBackgroundInert)\b/
            );
        }
    });

    it('delegates Modal.astro, Drawer, and CheckoutButton to the shared module', () => {
        assert.match(modal, /initModalController/);
        assert.match(drawerComponent, /bootDrawers/);
        assert.match(checkoutComponent, /bootCheckoutButtons/);
        assert.match(drawerWidget, /lockScroll/);
        assert.match(drawerWidget, /unlockScroll/);
        assert.match(drawerWidget, /trapTab/);
        assert.match(drawerWidget, /restoreFocus/);
        assert.match(drawerWidget, /onPageReady/);
        assert.match(checkoutWidget, /initModalController/);
        assert.match(checkoutWidget, /openModalById/);
        assert.match(checkoutWidget, /closeModalById/);
        assert.match(checkoutWidget, /onPageReady/);
    });
});
