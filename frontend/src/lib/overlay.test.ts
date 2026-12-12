import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    FOCUSABLE,
    lockScroll,
    onPageReady,
    restoreTrigger,
    saveTrigger,
    trapTab,
    unlockScroll
} from './overlay';

class FakeElement {
    private attrs = new Map<string, string>();
    public style: { overflow: string } = { overflow: '' };
    public hidden = false;
    public isConnected = true;
    public focusCalls: Array<FocusOptions | undefined> = [];
    private rectCount = 1;
    private descendants: FakeElement[] = [];

    constructor(options?: { hidden?: boolean; isConnected?: boolean; rectCount?: number }) {
        if (options?.hidden !== undefined) this.hidden = options.hidden;
        if (options?.isConnected !== undefined) this.isConnected = options.isConnected;
        if (options?.rectCount !== undefined) this.rectCount = options.rectCount;
    }

    setDescendants(items: FakeElement[]): void {
        this.descendants = items;
    }

    getAttribute(name: string): string | null {
        return this.attrs.has(name) ? (this.attrs.get(name) ?? null) : null;
    }

    setAttribute(name: string, value: string): void {
        this.attrs.set(name, value);
    }

    removeAttribute(name: string): void {
        this.attrs.delete(name);
    }

    getClientRects(): { length: number } {
        return { length: this.rectCount };
    }

    querySelectorAll(_selector: string): FakeElement[] {
        return this.descendants;
    }

    focus(options?: FocusOptions): void {
        this.focusCalls.push(options);
    }
}

class FakeNonHtmlElement {
    public isConnected = true;
    public focusCalls = 0;
    focus(): void {
        this.focusCalls += 1;
    }
}

function makeFakeDocument(options?: {
    readyState?: DocumentReadyState;
    activeElement?: Element | null;
}) {
    const listeners: Array<{ type: string; listener: () => void }> = [];
    const doc = {
        readyState: options?.readyState ?? 'complete',
        activeElement: options?.activeElement ?? null,
        addEventListener(type: string, listener: () => void) {
            listeners.push({ type, listener });
        }
    };
    return { doc: doc as unknown as Document, listeners };
}

function makeTabEvent(shiftKey = false) {
    let prevented = false;
    const event = {
        key: 'Tab',
        shiftKey,
        preventDefault() {
            prevented = true;
        }
    };
    return {
        event: event as unknown as KeyboardEvent,
        isPrevented: () => prevented
    };
}

describe('overlay helpers', () => {
    const originalHTMLElement = globalThis.HTMLElement;

    beforeEach(() => {
        globalThis.HTMLElement = FakeElement as unknown as typeof HTMLElement;
    });

    afterEach(() => {
        globalThis.HTMLElement = originalHTMLElement;
    });

    it('exports the expected FOCUSABLE selector', () => {
        assert.equal(
            FOCUSABLE,
            'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
    });

    describe('lockScroll and unlockScroll', () => {
        it('reference-counts stacked overlays and only restores overflow when locks reach zero', () => {
            const root = new FakeElement();
            const rootEl = root as unknown as HTMLElement;

            lockScroll(rootEl);
            assert.equal(root.getAttribute('data-wk-locks'), '1');
            assert.equal(root.style.overflow, 'hidden');

            lockScroll(rootEl);
            assert.equal(root.getAttribute('data-wk-locks'), '2');
            assert.equal(root.style.overflow, 'hidden');

            unlockScroll(rootEl);
            assert.equal(root.getAttribute('data-wk-locks'), '1');
            assert.equal(root.style.overflow, 'hidden');

            unlockScroll(rootEl);
            assert.equal(root.getAttribute('data-wk-locks'), null);
            assert.equal(root.style.overflow, '');
        });

        it('handles unlocking safely when no lock is active', () => {
            const root = new FakeElement();
            const rootEl = root as unknown as HTMLElement;
            root.style.overflow = 'hidden';

            unlockScroll(rootEl);
            assert.equal(root.getAttribute('data-wk-locks'), null);
            assert.equal(root.style.overflow, '');
        });
    });

    describe('trapTab', () => {
        it('keeps focus on container when there are zero visible focusable elements', () => {
            const container = new FakeElement();
            const hiddenBtn = new FakeElement({ hidden: true });
            const zeroRectBtn = new FakeElement({ rectCount: 0 });
            container.setDescendants([hiddenBtn, zeroRectBtn]);

            const { doc } = makeFakeDocument();
            const { event, isPrevented } = makeTabEvent(false);

            trapTab(event, container as unknown as HTMLElement, doc);

            assert.equal(isPrevented(), true);
            assert.equal(container.focusCalls.length, 1);
            assert.deepEqual(container.focusCalls[0], { preventScroll: true });
        });

        it('wraps forward Tab from the last visible focusable item to the first', () => {
            const container = new FakeElement();
            const first = new FakeElement();
            const middle = new FakeElement();
            const last = new FakeElement();
            const hiddenAfterLast = new FakeElement({ hidden: true });
            container.setDescendants([first, middle, last, hiddenAfterLast]);

            const { doc } = makeFakeDocument({ activeElement: last as unknown as Element });
            const { event, isPrevented } = makeTabEvent(false);

            trapTab(event, container as unknown as HTMLElement, doc);

            assert.equal(isPrevented(), true);
            assert.equal(first.focusCalls.length, 1);
            assert.equal(last.focusCalls.length, 0);
        });

        it('wraps Shift+Tab from the first visible focusable item to the last', () => {
            const container = new FakeElement();
            const first = new FakeElement();
            const last = new FakeElement();
            container.setDescendants([first, last]);

            const { doc } = makeFakeDocument({ activeElement: first as unknown as Element });
            const { event, isPrevented } = makeTabEvent(true);

            trapTab(event, container as unknown as HTMLElement, doc);

            assert.equal(isPrevented(), true);
            assert.equal(last.focusCalls.length, 1);
            assert.equal(first.focusCalls.length, 0);
        });

        it('does not interfere with Tab when focus is on a middle element', () => {
            const container = new FakeElement();
            const first = new FakeElement();
            const middle = new FakeElement();
            const last = new FakeElement();
            container.setDescendants([first, middle, last]);

            const { doc } = makeFakeDocument({ activeElement: middle as unknown as Element });
            const { event, isPrevented } = makeTabEvent(false);

            trapTab(event, container as unknown as HTMLElement, doc);

            assert.equal(isPrevented(), false);
            assert.equal(first.focusCalls.length, 0);
            assert.equal(last.focusCalls.length, 0);
        });
    });

    describe('saveTrigger and restoreTrigger', () => {
        it('restores focus to a connected trigger element with preventScroll and clears it', () => {
            const overlay = new FakeElement() as unknown as Element;
            const trigger = new FakeElement({ isConnected: true });
            const { doc } = makeFakeDocument();

            saveTrigger(overlay, trigger as unknown as Element, doc);
            restoreTrigger(overlay);

            assert.equal(trigger.focusCalls.length, 1);
            assert.deepEqual(trigger.focusCalls[0], { preventScroll: true });

            restoreTrigger(overlay);
            assert.equal(trigger.focusCalls.length, 1);
        });

        it('falls back to document.activeElement when no explicit trigger is passed', () => {
            const overlay = new FakeElement() as unknown as Element;
            const active = new FakeElement({ isConnected: true });
            const { doc } = makeFakeDocument({ activeElement: active as unknown as Element });

            saveTrigger(overlay, null, doc);
            restoreTrigger(overlay);

            assert.equal(active.focusCalls.length, 1);
            assert.deepEqual(active.focusCalls[0], { preventScroll: true });
        });

        it('does not focus a detached trigger element', () => {
            const overlay = new FakeElement() as unknown as Element;
            const trigger = new FakeElement({ isConnected: false });
            const { doc } = makeFakeDocument();

            saveTrigger(overlay, trigger as unknown as Element, doc);
            restoreTrigger(overlay);

            assert.equal(trigger.focusCalls.length, 0);
        });

        it('ignores non-HTMLElement triggers safely', () => {
            const overlay = new FakeElement() as unknown as Element;
            const nonHtml = new FakeNonHtmlElement();
            const { doc } = makeFakeDocument();

            saveTrigger(overlay, nonHtml as unknown as Element, doc);
            restoreTrigger(overlay);

            assert.equal(nonHtml.focusCalls, 0);
        });
    });

    describe('onPageReady', () => {
        it('registers DOMContentLoaded and astro:page-load when document is loading', () => {
            const { doc, listeners } = makeFakeDocument({ readyState: 'loading' });
            let calls = 0;
            const cb = () => {
                calls += 1;
            };

            onPageReady(cb, doc);

            assert.equal(calls, 0);
            assert.deepEqual(
                listeners.map((entry) => entry.type),
                ['DOMContentLoaded', 'astro:page-load']
            );
            assert.equal(listeners[0]?.listener, cb);
            assert.equal(listeners[1]?.listener, cb);
        });

        it('invokes callback immediately and registers astro:page-load when document is ready', () => {
            const { doc, listeners } = makeFakeDocument({ readyState: 'interactive' });
            let calls = 0;
            const cb = () => {
                calls += 1;
            };

            onPageReady(cb, doc);

            assert.equal(calls, 1);
            assert.deepEqual(
                listeners.map((entry) => entry.type),
                ['astro:page-load']
            );
            assert.equal(listeners[0]?.listener, cb);
        });
    });
});
