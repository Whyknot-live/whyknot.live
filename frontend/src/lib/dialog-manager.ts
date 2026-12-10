/**
 * Shared dialog controller with top-level portal root, reference-counted
 * background inertness, scroll locking, focus trapping, and Escape dismissal.
 *
 * Unifies Modal.astro, CheckoutButton.astro, Drawer.astro (and FilterDrawer.astro),
 * and CookieConsent.astro under one WCAG 2.2 Level A compliant lifecycle.
 */

export const PORTAL_ID = 'wk-dialog-portal';

export const BACKGROUND_LANDMARK_SELECTOR = [
    '.skip-link',
    'nav.main-nav',
    'main#main-content',
    'footer.site-footer',
].join(', ');

export const FOCUSABLE_SELECTOR = [
    'a[href]',
    'area[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(', ');

const MODAL_EXIT_MS = 180;
const WIRED_ATTR = 'data-wk-dialog-wired';
const LOCKS_ATTR = 'data-wk-locks';

export type DialogKind = 'modal' | 'drawer' | 'custom';
export type DialogCloseReason = 'escape' | 'overlay' | 'button' | 'api' | 'reset';

export interface OpenDialogOptions {
    root: HTMLElement;
    panel?: HTMLElement;
    kind?: DialogKind;
    portal?: boolean;
    trigger?: Element | null;
    onClose?: (reason: DialogCloseReason) => void;
}

export interface CloseDialogOptions {
    restoreFocus?: boolean;
    reason?: DialogCloseReason;
}

interface DialogEntry {
    root: HTMLElement;
    panel: HTMLElement;
    kind: DialogKind;
    portal: boolean;
    placeholder: Comment | null;
    trigger: HTMLElement | null;
    onClose?: (reason: DialogCloseReason) => void;
}

export interface WhyKnotDialogApi {
    openModal: (panelId: string, trigger?: Element | null) => boolean;
    closeModal: (panelId: string, options?: CloseDialogOptions) => boolean;
    openDrawer: (drawerId: string, trigger?: Element | null) => boolean;
    closeDrawer: (drawerId: string, options?: CloseDialogOptions) => boolean;
    openDialog: (options: OpenDialogOptions) => boolean;
    closeDialog: (target: HTMLElement | string, options?: CloseDialogOptions) => boolean;
    closeTop: (reason?: DialogCloseReason) => boolean;
    resetAll: () => void;
    getOpenCount: () => number;
    wireDOM: () => void;
}

export interface WhyKnotModalCompatApi {
    open: (panelId: string, trigger?: Element | null) => void;
    close: (panelId: string) => void;
}

declare global {
    interface Window {
        WhyKnotDialog?: WhyKnotDialogApi;
        WhyKnotModal?: WhyKnotModalCompatApi;
    }
}

function prefersReducedMotion(win: Window): boolean {
    if (typeof win.matchMedia !== 'function') return false;
    return win.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isElementFocusable(el: Element, win: Window): el is HTMLElement {
    if (!(el instanceof HTMLElement)) return false;
    if (el.hidden) return false;
    if (el.hasAttribute('inert') || el.closest('[inert]')) return false;
    if (el.getAttribute('aria-disabled') === 'true') return false;
    if (typeof win.getComputedStyle === 'function') {
        const style = win.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) {
        return false;
    }
    return true;
}

export function getFocusableElements(container: HTMLElement, win: Window = window): HTMLElement[] {
    return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter((el) =>
        isElementFocusable(el, win)
    );
}

export class DialogManager implements WhyKnotDialogApi {
    private readonly doc: Document;
    private readonly win: Window;
    private readonly stack: DialogEntry[] = [];
    private readonly exitTimers = new WeakMap<HTMLElement, number>();
    private keydownAttached = false;
    private lifecycleAttached = false;

    constructor(doc: Document = document, win: Window = window) {
        this.doc = doc;
        this.win = win;
    }

    init(): void {
        this.attachKeydown();
        this.attachLifecycleListeners();
        this.wireDOM();
    }

    getOpenCount(): number {
        return this.stack.length;
    }

    private getPortal(): HTMLElement | null {
        const existing = this.doc.getElementById(PORTAL_ID);
        if (existing) return existing;
        if (!this.doc.body) return null;
        const portal = this.doc.createElement('div');
        portal.id = PORTAL_ID;
        portal.setAttribute('data-dialog-portal', '');
        this.doc.body.appendChild(portal);
        return portal;
    }

    private findModalRoot(panelId: string): { root: HTMLElement; panel: HTMLElement } | null {
        if (!panelId) return null;
        const panel = this.doc.getElementById(panelId);
        if (!panel) return null;
        const root = panel.closest('[data-modal-root]');
        if (!root) return null;
        return { root: root as HTMLElement, panel };
    }

    private findDrawer(drawerId: string): HTMLElement | null {
        if (!drawerId) return null;
        const drawer = this.doc.getElementById(drawerId);
        if (!drawer || !drawer.hasAttribute('data-drawer')) return null;
        return drawer;
    }

    private findEntry(target: HTMLElement | string): DialogEntry | undefined {
        if (typeof target === 'string') {
            const byId = this.doc.getElementById(target);
            if (!byId) return undefined;
            return this.stack.find((entry) => entry.root === byId || entry.panel === byId);
        }
        return this.stack.find((entry) => entry.root === target || entry.panel === target);
    }

    private syncEnvironment(): void {
        const count = this.stack.length;
        const html = this.doc.documentElement;
        const landmarks = this.doc.querySelectorAll(BACKGROUND_LANDMARK_SELECTOR);

        if (count > 0) {
            html.setAttribute(LOCKS_ATTR, String(count));
            html.style.overflow = 'hidden';
            landmarks.forEach((el) => {
                el.setAttribute('inert', '');
            });
            // Mark lower stacked dialogs inert; keep only the topmost dialog interactive.
            this.stack.forEach((entry, index) => {
                if (index === count - 1) {
                    entry.root.removeAttribute('inert');
                } else {
                    entry.root.setAttribute('inert', '');
                }
            });
        } else {
            html.removeAttribute(LOCKS_ATTR);
            html.style.overflow = '';
            landmarks.forEach((el) => {
                el.removeAttribute('inert');
            });
        }
    }

    private portalIn(root: HTMLElement): Comment | null {
        const portal = this.getPortal();
        if (!portal || root.parentNode === portal) return null;
        const parent = root.parentNode;
        let placeholder: Comment | null = null;
        if (parent) {
            const label = root.id || root.querySelector('[id]')?.id || 'dialog';
            placeholder = this.doc.createComment(`wk-dialog-placeholder:${label}`);
            parent.insertBefore(placeholder, root);
        }
        portal.appendChild(root);
        return placeholder;
    }

    private portalOut(entry: DialogEntry): void {
        const { root, placeholder } = entry;
        entry.placeholder = null;
        if (placeholder && placeholder.parentNode) {
            placeholder.parentNode.insertBefore(root, placeholder);
            placeholder.parentNode.removeChild(placeholder);
            return;
        }
        // Guard against detached placeholders: never leave orphaned nodes in the portal.
        const portal = this.doc.getElementById(PORTAL_ID);
        if (portal && root.parentNode === portal) {
            portal.removeChild(root);
        }
    }

    private focusDialog(panel: HTMLElement): void {
        const autofocus = panel.querySelector('[data-modal-autofocus]');
        if (autofocus && isElementFocusable(autofocus, this.win)) {
            autofocus.focus({ preventScroll: true });
            return;
        }
        const focusables = getFocusableElements(panel, this.win);
        if (focusables.length > 0) {
            focusables[0].focus({ preventScroll: true });
            return;
        }
        panel.focus({ preventScroll: true });
    }

    openModal(panelId: string, trigger?: Element | null): boolean {
        const found = this.findModalRoot(panelId);
        if (!found) return false;
        return this.openDialog({
            root: found.root,
            panel: found.panel,
            kind: 'modal',
            portal: true,
            trigger,
        });
    }

    closeModal(panelId: string, options?: CloseDialogOptions): boolean {
        const found = this.findModalRoot(panelId);
        if (!found) return false;
        return this.closeDialog(found.root, options);
    }

    openDrawer(drawerId: string, trigger?: Element | null): boolean {
        const drawer = this.findDrawer(drawerId);
        if (!drawer) return false;
        return this.openDialog({
            root: drawer,
            panel: drawer,
            kind: 'drawer',
            portal: true,
            trigger,
        });
    }

    closeDrawer(drawerId: string, options?: CloseDialogOptions): boolean {
        const drawer = this.findDrawer(drawerId);
        if (!drawer) return false;
        return this.closeDialog(drawer, options);
    }

    openDialog(options: OpenDialogOptions): boolean {
        const {
            root,
            panel = (root.querySelector('[data-modal]') as HTMLElement | null) ?? root,
            kind = 'custom',
            portal = kind === 'modal' || kind === 'drawer',
            trigger,
            onClose,
        } = options;

        if (this.stack.some((entry) => entry.root === root)) {
            return false;
        }

        const pendingTimer = this.exitTimers.get(root);
        if (pendingTimer !== undefined) {
            this.win.clearTimeout(pendingTimer);
            this.exitTimers.delete(root);
        }

        const resolvedTrigger =
            trigger instanceof HTMLElement
                ? trigger
                : this.doc.activeElement instanceof HTMLElement
                  ? this.doc.activeElement
                  : null;

        const placeholder = portal ? this.portalIn(root) : null;

        const entry: DialogEntry = {
            root,
            panel,
            kind,
            portal,
            placeholder,
            trigger: resolvedTrigger,
            onClose,
        };

        this.stack.push(entry);

        if (kind === 'modal') {
            root.setAttribute('data-modal-state', 'open');
            root.removeAttribute('inert');
            root.hidden = false;
            // Flush layout before adding .open so opacity/transform transitions still run
            // while visibility becomes visible synchronously for immediate focus().
            if (!prefersReducedMotion(this.win)) {
                void root.offsetWidth;
            }
            root.classList.add('open');
        } else if (kind === 'drawer') {
            root.setAttribute('data-drawer-state', 'open');
            root.setAttribute('aria-hidden', 'false');
            root.removeAttribute('inert');
            root.classList.add('open');
        } else {
            root.setAttribute('aria-hidden', 'false');
            root.removeAttribute('inert');
        }

        this.syncEnvironment();
        this.focusDialog(panel);
        return true;
    }

    closeDialog(target: HTMLElement | string, options: CloseDialogOptions = {}): boolean {
        const entry = this.findEntry(target);
        if (!entry) return false;

        const { restoreFocus = true, reason = 'api' } = options;
        const index = this.stack.indexOf(entry);
        if (index !== -1) {
            this.stack.splice(index, 1);
        }

        const { root, kind, trigger, onClose } = entry;

        if (kind === 'modal') {
            root.removeAttribute('data-modal-state');
            root.classList.remove('open');
            if (entry.portal) {
                this.portalOut(entry);
            }
            if (prefersReducedMotion(this.win)) {
                root.hidden = true;
            } else {
                const timer = this.win.setTimeout(() => {
                    this.exitTimers.delete(root);
                    if (root.getAttribute('data-modal-state') !== 'open') {
                        root.hidden = true;
                    }
                }, MODAL_EXIT_MS);
                this.exitTimers.set(root, timer);
            }
        } else if (kind === 'drawer') {
            root.removeAttribute('data-drawer-state');
            root.classList.remove('open');
            root.setAttribute('aria-hidden', 'true');
            root.setAttribute('inert', '');
            if (entry.portal) {
                this.portalOut(entry);
            }
        } else {
            root.setAttribute('aria-hidden', 'true');
            root.setAttribute('inert', '');
            if (entry.portal) {
                this.portalOut(entry);
            }
        }

        this.syncEnvironment();

        if (onClose) {
            onClose(reason);
        }

        if (restoreFocus && trigger && trigger.isConnected && !trigger.closest('[inert]')) {
            trigger.focus({ preventScroll: true });
        }

        return true;
    }

    closeTop(reason: DialogCloseReason = 'escape'): boolean {
        const top = this.stack[this.stack.length - 1];
        if (!top) return false;
        return this.closeDialog(top.root, { restoreFocus: true, reason });
    }

    resetAll(): void {
        while (this.stack.length > 0) {
            const top = this.stack[this.stack.length - 1];
            this.closeDialog(top.root, { restoreFocus: false, reason: 'reset' });
        }

        const portal = this.doc.getElementById(PORTAL_ID);
        if (portal) {
            while (portal.firstChild) {
                portal.removeChild(portal.firstChild);
            }
        }

        this.syncEnvironment();
    }

    private readonly handleKeydown = (event: KeyboardEvent): void => {
        if (this.stack.length === 0) return;
        const top = this.stack[this.stack.length - 1];
        if (!top) return;

        if (event.key === 'Escape') {
            event.preventDefault();
            this.closeTop('escape');
            return;
        }

        if (event.key !== 'Tab') return;

        const items = getFocusableElements(top.panel, this.win);
        if (items.length === 0) {
            event.preventDefault();
            top.panel.focus({ preventScroll: true });
            return;
        }

        const first = items[0];
        const last = items[items.length - 1];
        const active = this.doc.activeElement;

        if (!active || !top.panel.contains(active) || active === top.panel) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
            return;
        }

        if (event.shiftKey && active === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
        }
    };

    private attachKeydown(): void {
        if (this.keydownAttached) return;
        this.keydownAttached = true;
        this.doc.addEventListener('keydown', this.handleKeydown);
    }

    private attachLifecycleListeners(): void {
        if (this.lifecycleAttached) return;
        this.lifecycleAttached = true;
        this.doc.addEventListener('astro:before-swap', () => {
            this.resetAll();
        });
        this.doc.addEventListener('astro:page-load', () => {
            this.resetAll();
            this.wireDOM();
        });
    }

    wireDOM(): void {
        this.doc.querySelectorAll(`[data-modal-open]:not([${WIRED_ATTR}])`).forEach((trigger) => {
            trigger.setAttribute(WIRED_ATTR, 'true');
            trigger.addEventListener('click', () => {
                const panelId = trigger.getAttribute('data-modal-open') ?? '';
                this.openModal(panelId, trigger);
            });
        });

        this.doc.querySelectorAll(`[data-modal-root]:not([${WIRED_ATTR}])`).forEach((rootEl) => {
            const root = rootEl as HTMLElement;
            root.setAttribute(WIRED_ATTR, 'true');
            root.querySelector('[data-modal-overlay]')?.addEventListener('click', () => {
                this.closeDialog(root, { restoreFocus: true, reason: 'overlay' });
            });
            root.querySelectorAll('[data-modal-close], [data-dialog-cancel]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    this.closeDialog(root, { restoreFocus: true, reason: 'button' });
                });
            });
        });

        this.doc.querySelectorAll(`[data-drawer-open]:not([${WIRED_ATTR}])`).forEach((trigger) => {
            trigger.setAttribute(WIRED_ATTR, 'true');
            trigger.addEventListener('click', () => {
                const drawerId = trigger.getAttribute('data-drawer-open') ?? '';
                this.openDrawer(drawerId, trigger);
            });
        });

        this.doc.querySelectorAll(`[data-drawer]:not([${WIRED_ATTR}])`).forEach((drawerEl) => {
            const drawer = drawerEl as HTMLElement;
            drawer.setAttribute(WIRED_ATTR, 'true');
            drawer.querySelectorAll('[data-drawer-close]').forEach((btn) => {
                btn.addEventListener('click', () => {
                    this.closeDialog(drawer, { restoreFocus: true, reason: 'button' });
                });
            });
        });
    }
}

let singleton: DialogManager | null = null;

export function getDialogManager(): DialogManager {
    if (!singleton) {
        singleton = new DialogManager();
    }
    return singleton;
}

export function initDialogManager(): DialogManager {
    const manager = getDialogManager();
    manager.init();

    if (typeof window !== 'undefined') {
        window.WhyKnotDialog = manager;
        window.WhyKnotModal = {
            open: (panelId: string, trigger?: Element | null) => {
                manager.openModal(panelId, trigger ?? null);
            },
            close: (panelId: string) => {
                manager.closeModal(panelId);
            },
        };
    }

    return manager;
}

export function openModal(panelId: string, trigger?: Element | null): boolean {
    return initDialogManager().openModal(panelId, trigger);
}

export function closeModal(panelId: string, options?: CloseDialogOptions): boolean {
    return initDialogManager().closeModal(panelId, options);
}
