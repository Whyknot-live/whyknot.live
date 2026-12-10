import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    BACKGROUND_LANDMARK_SELECTOR,
    DialogManager,
    FOCUSABLE_SELECTOR,
    PORTAL_ID,
} from './dialog-manager';

type Listener = (event: unknown) => void;

function isNodeConnected(node: FakeNode): boolean {
    let current: FakeNode | null = node;
    while (current) {
        if (current instanceof FakeElement && current.tagName === 'HTML') return true;
        current = current.parentNode;
    }
    return false;
}

function findClosest(el: FakeElement, selector: string): FakeElement | null {
    let cur: FakeElement | null = el;
    while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentNode;
    }
    return null;
}

class FakeNode {
    parentNode: FakeElement | null = null;
    readonly childNodes: FakeNode[] = [];

    get firstChild(): FakeNode | null {
        return this.childNodes[0] ?? null;
    }

    get isConnected(): boolean {
        return isNodeConnected(this);
    }
}

class FakeComment extends FakeNode {
    readonly nodeType = 8;
    readonly data: string;

    constructor(data: string) {
        super();
        this.data = data;
    }
}

class FakeElement extends FakeNode {
    readonly tagName: string;
    readonly attrs = new Map<string, string>();
    readonly classes = new Set<string>();
    readonly style: Record<string, string> = {};
    readonly listeners = new Map<string, Listener[]>();
    hidden = false;
    offsetWidth = 100;
    private readonly doc: FakeDocument;

    constructor(tagName: string, doc: FakeDocument) {
        super();
        this.tagName = tagName.toUpperCase();
        this.doc = doc;
    }

    get id(): string {
        return this.attrs.get('id') ?? '';
    }

    set id(val: string) {
        this.attrs.set('id', val);
    }

    get classList() {
        return {
            add: (cls: string) => this.classes.add(cls),
            remove: (cls: string) => this.classes.delete(cls),
            contains: (cls: string) => this.classes.has(cls),
        };
    }

    setAttribute(name: string, value: string): void {
        if (name === 'class') {
            this.classes.clear();
            value.split(/\s+/).filter(Boolean).forEach((c) => this.classes.add(c));
        }
        this.attrs.set(name, value);
    }

    getAttribute(name: string): string | null {
        return this.attrs.get(name) ?? null;
    }

    hasAttribute(name: string): boolean {
        return this.attrs.has(name);
    }

    removeAttribute(name: string): void {
        this.attrs.delete(name);
    }

    appendChild<T extends FakeNode>(node: T): T {
        if (node.parentNode) {
            node.parentNode.removeChild(node);
        }
        node.parentNode = this;
        this.childNodes.push(node);
        return node;
    }

    insertBefore<T extends FakeNode>(node: T, ref: FakeNode | null): T {
        if (node.parentNode) {
            node.parentNode.removeChild(node);
        }
        node.parentNode = this;
        const idx = ref ? this.childNodes.indexOf(ref) : -1;
        if (idx === -1) {
            this.childNodes.push(node);
        } else {
            this.childNodes.splice(idx, 0, node);
        }
        return node;
    }

    removeChild<T extends FakeNode>(node: T): T {
        const idx = this.childNodes.indexOf(node);
        if (idx !== -1) {
            this.childNodes.splice(idx, 1);
            node.parentNode = null;
        }
        return node;
    }

    contains(other: FakeNode | null): boolean {
        let cur: FakeNode | null = other;
        while (cur) {
            if (cur === this) return true;
            cur = cur.parentNode;
        }
        return false;
    }

    focus(): void {
        if (!this.isConnected || this.hidden || this.hasAttribute('inert') || this.closest('[inert]')) {
            return;
        }
        this.doc.activeElement = this;
    }

    getClientRects(): unknown[] {
        return this.hidden ? [] : [{ width: 10, height: 10 }];
    }

    addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
    }

    dispatchEvent(type: string, event: unknown = {}): void {
        const list = this.listeners.get(type) ?? [];
        list.forEach((fn) => fn(event));
    }

    matches(selector: string): boolean {
        return selector
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .some((part) => this.matchesSingle(part));
    }

    private matchesSingle(sel: string): boolean {
        // Handle :not(...) clauses
        const notClauses: string[] = [];
        const base = sel.replace(/:not\(([^)]+)\)/g, (_, inner: string) => {
            notClauses.push(inner.trim());
            return '';
        });

        for (const inner of notClauses) {
            if (this.matchesSingle(inner)) return false;
        }

        // Attribute selectors: [attr] or [attr="val"]
        const attrRegex = /\[([^\]=]+)(?:="([^"]*)")?\]/g;
        let match: RegExpExecArray | null;
        while ((match = attrRegex.exec(base)) !== null) {
            const [, attrName, attrVal] = match;
            if (!this.hasAttribute(attrName)) return false;
            if (attrVal !== undefined && this.getAttribute(attrName) !== attrVal) return false;
        }

        const withoutAttrs = base.replace(attrRegex, '');
        const tagMatch = withoutAttrs.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
        if (tagMatch && this.tagName !== tagMatch[0].toUpperCase()) return false;

        const idMatch = withoutAttrs.match(/#([a-zA-Z0-9_-]+)/);
        if (idMatch && this.id !== idMatch[1]) return false;

        const classMatches = withoutAttrs.match(/\.([a-zA-Z0-9_-]+)/g) ?? [];
        for (const cls of classMatches) {
            if (!this.classes.has(cls.slice(1))) return false;
        }

        return true;
    }

    closest(selector: string): FakeElement | null {
        return findClosest(this, selector);
    }

    querySelectorAll(selector: string): FakeElement[] {
        const results: FakeElement[] = [];
        const walk = (node: FakeNode) => {
            for (const child of node.childNodes) {
                if (child instanceof FakeElement) {
                    if (child.matches(selector)) results.push(child);
                    walk(child);
                }
            }
        };
        walk(this);
        return results;
    }

    querySelector(selector: string): FakeElement | null {
        return this.querySelectorAll(selector)[0] ?? null;
    }
}

class FakeDocument {
    readonly documentElement: FakeElement;
    readonly body: FakeElement;
    readonly listeners = new Map<string, Listener[]>();
    activeElement: FakeElement | null = null;

    constructor() {
        this.documentElement = new FakeElement('html', this);
        this.body = new FakeElement('body', this);
        this.documentElement.appendChild(this.body);
    }

    createElement(tag: string): FakeElement {
        return new FakeElement(tag, this);
    }

    createComment(data: string): FakeComment {
        return new FakeComment(data);
    }

    getElementById(id: string): FakeElement | null {
        return this.documentElement.querySelector(`#${id}`);
    }

    querySelectorAll(selector: string): FakeElement[] {
        return this.documentElement.querySelectorAll(selector);
    }

    querySelector(selector: string): FakeElement | null {
        return this.documentElement.querySelector(selector);
    }

    addEventListener(type: string, fn: Listener): void {
        const list = this.listeners.get(type) ?? [];
        list.push(fn);
        this.listeners.set(type, list);
    }

    dispatchKeydown(key: string, shiftKey = false): { defaultPrevented: boolean } {
        let defaultPrevented = false;
        const event = {
            key,
            shiftKey,
            preventDefault: () => {
                defaultPrevented = true;
            },
        };
        (this.listeners.get('keydown') ?? []).forEach((fn) => fn(event));
        return { defaultPrevented };
    }

    dispatchEvent(type: string): void {
        (this.listeners.get(type) ?? []).forEach((fn) => fn({}));
    }
}

function createFakeWindow() {
    const timers = new Map<number, () => void>();
    let nextId = 1;
    return {
        matchMedia: () => ({ matches: true }),
        getComputedStyle: () => ({ display: 'block', visibility: 'visible' }),
        setTimeout: (fn: () => void) => {
            const id = nextId++;
            timers.set(id, fn);
            return id;
        },
        clearTimeout: (id: number) => {
            timers.delete(id);
        },
    };
}

function buildTestPage() {
    const doc = new FakeDocument();
    const win = createFakeWindow();

    const skip = doc.createElement('a');
    skip.setAttribute('href', '#main-content');
    skip.setAttribute('class', 'skip-link');
    doc.body.appendChild(skip);

    const nav = doc.createElement('nav');
    nav.setAttribute('class', 'main-nav');
    doc.body.appendChild(nav);

    const main = doc.createElement('main');
    main.id = 'main-content';
    doc.body.appendChild(main);

    const footer = doc.createElement('footer');
    footer.setAttribute('class', 'site-footer');
    doc.body.appendChild(footer);

    const portal = doc.createElement('div');
    portal.id = PORTAL_ID;
    portal.setAttribute('data-dialog-portal', '');
    doc.body.appendChild(portal);

    const cookie = doc.createElement('div');
    cookie.id = 'cookie-consent-banner';
    cookie.setAttribute('role', 'dialog');
    cookie.setAttribute('aria-modal', 'true');
    cookie.setAttribute('aria-hidden', 'true');
    cookie.setAttribute('inert', '');
    cookie.setAttribute('tabindex', '-1');
    const cookieLink1 = doc.createElement('a');
    cookieLink1.setAttribute('href', '/cookie-policy');
    cookieLink1.setAttribute('class', 'cookie-link');
    const cookieLink2 = doc.createElement('a');
    cookieLink2.setAttribute('href', '/privacy-policy');
    cookieLink2.setAttribute('class', 'cookie-link');
    const cookieBtn = doc.createElement('button');
    cookieBtn.id = 'cookie-accept-all';
    cookie.appendChild(cookieLink1);
    cookie.appendChild(cookieLink2);
    cookie.appendChild(cookieBtn);
    doc.body.appendChild(cookie);

    const toast = doc.createElement('div');
    toast.setAttribute('data-toasts', '');
    toast.setAttribute('aria-live', 'polite');
    doc.body.appendChild(toast);

    const trigger = doc.createElement('button');
    trigger.id = 'open-checkout';
    main.appendChild(trigger);

    const modalRoot = doc.createElement('div');
    modalRoot.setAttribute('class', 'wk-modal-root');
    modalRoot.setAttribute('data-modal-root', '');
    modalRoot.hidden = true;

    const overlay = doc.createElement('div');
    overlay.setAttribute('data-modal-overlay', '');
    modalRoot.appendChild(overlay);

    const modalPanel = doc.createElement('div');
    modalPanel.id = 'rzp-modal-verified';
    modalPanel.setAttribute('data-modal', '');
    modalPanel.setAttribute('role', 'dialog');
    modalPanel.setAttribute('aria-modal', 'true');
    modalPanel.setAttribute('tabindex', '-1');

    const closeBtn = doc.createElement('button');
    closeBtn.setAttribute('data-modal-close', '');
    const emailInput = doc.createElement('input');
    emailInput.id = 'rzp-email-verified';
    emailInput.setAttribute('data-modal-autofocus', '');
    const submitBtn = doc.createElement('button');
    submitBtn.id = 'rzp-submit-verified';

    modalPanel.appendChild(closeBtn);
    modalPanel.appendChild(emailInput);
    modalPanel.appendChild(submitBtn);
    modalRoot.appendChild(modalPanel);
    main.appendChild(modalRoot);

    const drawerTrigger = doc.createElement('button');
    drawerTrigger.id = 'open-drawer';
    drawerTrigger.setAttribute('data-drawer-open', 'demo-drawer');
    main.appendChild(drawerTrigger);

    const drawer = doc.createElement('aside');
    drawer.id = 'demo-drawer';
    drawer.setAttribute('data-drawer', '');
    drawer.setAttribute('role', 'dialog');
    drawer.setAttribute('aria-modal', 'true');
    drawer.setAttribute('aria-hidden', 'true');
    drawer.setAttribute('inert', '');
    drawer.setAttribute('tabindex', '-1');
    const drawerClose = doc.createElement('button');
    drawerClose.setAttribute('data-drawer-close', '');
    drawer.appendChild(drawerClose);
    main.appendChild(drawer);

    return {
        doc,
        win,
        skip,
        nav,
        main,
        footer,
        portal,
        cookie,
        cookieLink1,
        cookieLink2,
        cookieBtn,
        toast,
        trigger,
        modalRoot,
        modalPanel,
        closeBtn,
        emailInput,
        submitBtn,
        drawerTrigger,
        drawer,
        drawerClose,
    };
}

function withFakeDOM(fn: () => void): void {
    const originalHTMLElement = globalThis.HTMLElement;
    (globalThis as unknown as Record<string, unknown>).HTMLElement = FakeElement;
    try {
        fn();
    } finally {
        (globalThis as unknown as Record<string, unknown>).HTMLElement = originalHTMLElement;
    }
}

describe('DialogManager', () => {
    it('portals a modal into #wk-dialog-portal, marks landmarks inert (excluding toasts), focuses autofocus input, and restores DOM slot on close', () => {
        withFakeDOM(() => {
            const page = buildTestPage();
            const manager = new DialogManager(
                page.doc as unknown as Document,
                page.win as unknown as Window
            );
            manager.init();

            page.trigger.focus();
            const opened = manager.openModal('rzp-modal-verified', page.trigger as unknown as Element);
            assert.strictEqual(opened, true);

            // Portaled into #wk-dialog-portal with a comment placeholder left in main
            assert.strictEqual(page.modalRoot.parentNode, page.portal);
            assert.strictEqual(page.portal.childNodes.length, 1);
            assert.ok(page.main.childNodes.some((n) => n instanceof FakeComment));

            // Background landmarks are inert, Toast is excluded, modal is NOT inert
            assert.strictEqual(page.skip.hasAttribute('inert'), true);
            assert.strictEqual(page.nav.hasAttribute('inert'), true);
            assert.strictEqual(page.main.hasAttribute('inert'), true);
            assert.strictEqual(page.footer.hasAttribute('inert'), true);
            assert.strictEqual(page.toast.hasAttribute('inert'), false);
            assert.strictEqual(page.modalRoot.hasAttribute('inert'), false);
            assert.strictEqual(page.doc.documentElement.getAttribute('data-wk-locks'), '1');
            assert.strictEqual(page.doc.documentElement.style.overflow, 'hidden');

            // Focus moved immediately to [data-modal-autofocus] email input
            assert.strictEqual(page.doc.activeElement, page.emailInput);

            // Close via Escape restores original DOM slot, clears inert/locks, restores trigger focus
            const esc = page.doc.dispatchKeydown('Escape');
            assert.strictEqual(esc.defaultPrevented, true);
            assert.strictEqual(page.modalRoot.parentNode, page.main);
            assert.strictEqual(page.portal.childNodes.length, 0);
            assert.strictEqual(page.main.childNodes.some((n) => n instanceof FakeComment), false);
            assert.strictEqual(page.main.hasAttribute('inert'), false);
            assert.strictEqual(page.skip.hasAttribute('inert'), false);
            assert.strictEqual(page.nav.hasAttribute('inert'), false);
            assert.strictEqual(page.footer.hasAttribute('inert'), false);
            assert.strictEqual(page.doc.documentElement.hasAttribute('data-wk-locks'), false);
            assert.strictEqual(page.doc.documentElement.style.overflow, '');
            assert.strictEqual(page.doc.activeElement, page.trigger);
        });
    });

    it('traps Tab and Shift+Tab within the topmost dialog including links, switches, and buttons', () => {
        withFakeDOM(() => {
            const page = buildTestPage();
            const manager = new DialogManager(
                page.doc as unknown as Document,
                page.win as unknown as Window
            );
            manager.init();

            let closeReason = '';
            manager.openDialog({
                root: page.cookie as unknown as HTMLElement,
                panel: page.cookie as unknown as HTMLElement,
                kind: 'custom',
                portal: false,
                onClose: (reason) => {
                    closeReason = reason;
                },
            });

            // First focusable element is the Cookie Policy link (a[href])
            assert.strictEqual(page.doc.activeElement, page.cookieLink1);
            assert.strictEqual(page.main.hasAttribute('inert'), true);

            // Shift+Tab from first wraps to last button
            const shiftTab = page.doc.dispatchKeydown('Tab', true);
            assert.strictEqual(shiftTab.defaultPrevented, true);
            assert.strictEqual(page.doc.activeElement, page.cookieBtn);

            // Tab from last wraps back to first link
            const fwdTab = page.doc.dispatchKeydown('Tab', false);
            assert.strictEqual(fwdTab.defaultPrevented, true);
            assert.strictEqual(page.doc.activeElement, page.cookieLink1);

            // Escape closes cookie banner and passes 'escape' reason
            page.doc.dispatchKeydown('Escape');
            assert.strictEqual(closeReason, 'escape');
            assert.strictEqual(page.cookie.getAttribute('aria-hidden'), 'true');
            assert.strictEqual(page.cookie.hasAttribute('inert'), true);
            assert.strictEqual(page.main.hasAttribute('inert'), false);
        });
    });

    it('manages stacked dialogs with reference-counted locks and inert lower dialogs', () => {
        withFakeDOM(() => {
            const page = buildTestPage();
            const manager = new DialogManager(
                page.doc as unknown as Document,
                page.win as unknown as Window
            );
            manager.init();

            manager.openDrawer('demo-drawer', page.drawerTrigger as unknown as Element);
            assert.strictEqual(manager.getOpenCount(), 1);
            assert.strictEqual(page.drawer.parentNode, page.portal);
            assert.strictEqual(page.doc.documentElement.getAttribute('data-wk-locks'), '1');

            // Open a modal on top of the drawer
            manager.openModal('rzp-modal-verified', page.drawerClose as unknown as Element);
            assert.strictEqual(manager.getOpenCount(), 2);
            assert.strictEqual(page.doc.documentElement.getAttribute('data-wk-locks'), '2');
            assert.strictEqual(page.drawer.hasAttribute('inert'), true);
            assert.strictEqual(page.modalRoot.hasAttribute('inert'), false);

            // Escape closes only the topmost modal; drawer becomes interactive again
            page.doc.dispatchKeydown('Escape');
            assert.strictEqual(manager.getOpenCount(), 1);
            assert.strictEqual(page.doc.documentElement.getAttribute('data-wk-locks'), '1');
            assert.strictEqual(page.drawer.hasAttribute('inert'), false);
            assert.strictEqual(page.main.hasAttribute('inert'), true);
            assert.strictEqual(page.doc.activeElement, page.drawerClose);

            // Second Escape closes drawer and unlocks everything
            page.doc.dispatchKeydown('Escape');
            assert.strictEqual(manager.getOpenCount(), 0);
            assert.strictEqual(page.portal.childNodes.length, 0);
            assert.strictEqual(page.main.hasAttribute('inert'), false);
            assert.strictEqual(page.doc.documentElement.hasAttribute('data-wk-locks'), false);
            assert.strictEqual(page.doc.activeElement, page.drawerTrigger);
        });
    });

    it('cleans up open dialogs and portal orphans on astro:page-load', () => {
        withFakeDOM(() => {
            const page = buildTestPage();
            const manager = new DialogManager(
                page.doc as unknown as Document,
                page.win as unknown as Window
            );
            manager.init();

            manager.openModal('rzp-modal-verified', page.trigger as unknown as Element);
            assert.strictEqual(page.portal.childNodes.length, 1);

            page.doc.dispatchEvent('astro:page-load');
            assert.strictEqual(manager.getOpenCount(), 0);
            assert.strictEqual(page.portal.childNodes.length, 0);
            assert.strictEqual(page.main.hasAttribute('inert'), false);
            assert.strictEqual(page.doc.documentElement.hasAttribute('data-wk-locks'), false);
        });
    });

    it('exports unified focusable and background landmark selectors', () => {
        assert.ok(FOCUSABLE_SELECTOR.includes('a[href]'));
        assert.ok(FOCUSABLE_SELECTOR.includes('button:not([disabled])'));
        assert.ok(BACKGROUND_LANDMARK_SELECTOR.includes('.skip-link'));
        assert.ok(BACKGROUND_LANDMARK_SELECTOR.includes('nav.main-nav'));
        assert.ok(BACKGROUND_LANDMARK_SELECTOR.includes('main#main-content'));
        assert.ok(BACKGROUND_LANDMARK_SELECTOR.includes('footer.site-footer'));
        assert.strictEqual(BACKGROUND_LANDMARK_SELECTOR.includes('data-toasts'), false);
    });
});
