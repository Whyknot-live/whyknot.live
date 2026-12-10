/**
 * Shared client overlay controller for WhyKnot modals and drawers.
 *
 * Centralizes:
 * - Reference-counted scroll locking (`data-wk-locks` on `<html>`)
 * - Background landmark `inert` coverage (`.skip-link`, `nav.main-nav`, `main`, `footer.site-footer`)
 * - Portaling nested overlays to `document.body` so `inert` on `<main>` never disables the open overlay
 * - Full `Tab` / `Shift+Tab` focus trapping (including `a[href]`, buttons, inputs, switches, etc.)
 * - `Escape` dismissal and trigger focus restoration
 */

export const FOCUSABLE_SELECTOR =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const BACKGROUND_LANDMARK_SELECTOR = '.skip-link, nav.main-nav, main, footer.site-footer';

const MODAL_EXIT_MS = 180;

export interface OverlayWindow extends Window {
    WhyKnotModal?: {
        open: (panelId: string, trigger?: Element | null) => void;
        close: (panelId: string) => void;
    };
}

interface OverlayElement extends HTMLElement {
    wkTrigger?: Element | null;
}

function prefersReducedMotion(): boolean {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
        : false;
}

export function lockOverlayScroll(doc: Document = document): number {
    const root = doc.documentElement;
    const next = Number(root.getAttribute('data-wk-locks') ?? '0') + 1;
    root.setAttribute('data-wk-locks', String(next));
    root.style.overflow = 'hidden';
    return next;
}

export function unlockOverlayScroll(doc: Document = document): number {
    const root = doc.documentElement;
    const current = Number(root.getAttribute('data-wk-locks') ?? '0');
    if (current <= 1) {
        root.removeAttribute('data-wk-locks');
        root.style.overflow = '';
        return 0;
    }
    const next = current - 1;
    root.setAttribute('data-wk-locks', String(next));
    return next;
}

export function setBackgroundInert(on: boolean, doc: Document = document): void {
    const hasLocks = doc.documentElement.hasAttribute('data-wk-locks');
    doc.querySelectorAll(BACKGROUND_LANDMARK_SELECTOR).forEach((el) => {
        if (on) {
            el.setAttribute('inert', '');
        } else if (!hasLocks) {
            el.removeAttribute('inert');
        }
    });
}

/**
 * Ensures an overlay root is not nested inside a background landmark that will
 * receive `inert` when an overlay opens (since `inert` inherits to descendants).
 */
export function ensureOverlayOutsideLandmarks(overlay: HTMLElement, doc: Document = document): void {
    if (!doc.body || overlay.parentElement === doc.body) return;
    if (overlay.closest(BACKGROUND_LANDMARK_SELECTOR)) {
        doc.body.appendChild(overlay);
    }
}

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
        if (el.hidden) return false;
        if (el.getAttribute('aria-hidden') === 'true') return false;
        if (typeof el.closest === 'function' && el.closest('[inert], [hidden]')) return false;
        if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false;
        return true;
    });
}

export function focusFirstElement(container: HTMLElement, autofocusSelector?: string): void {
    const autofocus = autofocusSelector ? container.querySelector<HTMLElement>(autofocusSelector) : null;
    const target =
        autofocus && !autofocus.hidden && !autofocus.hasAttribute('disabled')
            ? autofocus
            : getFocusableElements(container)[0];
    if (target) {
        target.focus({ preventScroll: true });
    } else {
        container.focus({ preventScroll: true });
    }
}

export function trapFocusKeydown(event: KeyboardEvent, container: HTMLElement, doc: Document = document): void {
    if (event.key !== 'Tab') return;
    const items = getFocusableElements(container);
    if (items.length === 0) {
        event.preventDefault();
        container.focus({ preventScroll: true });
        return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = doc.activeElement;
    const insideItems = active instanceof HTMLElement && items.includes(active);

    if (event.shiftKey) {
        if (!insideItems || active === first) {
            event.preventDefault();
            last.focus();
        }
    } else if (!insideItems || active === last) {
        event.preventDefault();
        first.focus();
    }
}

export function restoreFocus(trigger: Element | null | undefined): void {
    if (!(trigger instanceof HTMLElement)) return;
    if (!trigger.isConnected) return;
    if (typeof trigger.closest === 'function' && trigger.closest('[inert], [aria-hidden="true"], [hidden]')) return;
    trigger.focus({ preventScroll: true });
}

function rootForModalPanel(panelId: string, doc: Document = document): OverlayElement | null {
    const panel = doc.getElementById(panelId);
    if (!(panel instanceof HTMLElement)) return null;
    const root = panel.closest('[data-modal-root]');
    return root instanceof HTMLElement ? (root as OverlayElement) : null;
}

export function openModalRoot(root: HTMLElement, trigger?: Element | null, doc: Document = document): void {
    const overlayRoot = root as OverlayElement;
    if (overlayRoot.getAttribute('data-modal-state') === 'open') return;
    ensureOverlayOutsideLandmarks(overlayRoot, doc);
    overlayRoot.setAttribute('data-modal-state', 'open');
    overlayRoot.wkTrigger = trigger ?? doc.activeElement ?? null;
    overlayRoot.hidden = false;
    lockOverlayScroll(doc);
    setBackgroundInert(true, doc);
    const focusModal = () => {
        if (overlayRoot.getAttribute('data-modal-state') !== 'open') return;
        const panel = overlayRoot.querySelector<HTMLElement>('[data-modal]');
        if (panel) {
            focusFirstElement(panel, '[data-modal-autofocus]');
        }
    };
    if (prefersReducedMotion()) {
        overlayRoot.classList.add('open');
        focusModal();
    } else {
        requestAnimationFrame(() => {
            overlayRoot.classList.add('open');
            focusModal();
        });
    }
}

export function closeModalRoot(root: HTMLElement, doc: Document = document): void {
    const overlayRoot = root as OverlayElement;
    if (overlayRoot.getAttribute('data-modal-state') !== 'open') return;
    overlayRoot.removeAttribute('data-modal-state');
    overlayRoot.classList.remove('open');
    if (prefersReducedMotion()) {
        overlayRoot.hidden = true;
    } else {
        window.setTimeout(() => {
            if (overlayRoot.getAttribute('data-modal-state') !== 'open') {
                overlayRoot.hidden = true;
            }
        }, MODAL_EXIT_MS);
    }
    unlockOverlayScroll(doc);
    setBackgroundInert(false, doc);
    const trigger = overlayRoot.wkTrigger;
    overlayRoot.wkTrigger = null;
    restoreFocus(trigger);
}

export function wireModalRoot(root: HTMLElement, doc: Document = document): void {
    if (root.hasAttribute('data-wired')) return;
    root.setAttribute('data-wired', 'true');
    ensureOverlayOutsideLandmarks(root, doc);
    root.querySelector('[data-modal-overlay]')?.addEventListener('click', () => closeModalRoot(root, doc));
    root.querySelectorAll('[data-modal-close], [data-dialog-cancel]').forEach((btn) => {
        btn.addEventListener('click', () => closeModalRoot(root, doc));
    });
    root.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeModalRoot(root, doc);
            return;
        }
        if (event.key === 'Tab') {
            const panel = root.querySelector<HTMLElement>('[data-modal]');
            if (panel) trapFocusKeydown(event, panel, doc);
        }
    });
}

export function openModalById(panelId: string, trigger?: Element | null, doc: Document = document): void {
    const root = rootForModalPanel(panelId, doc);
    if (!root) return;
    wireModalRoot(root, doc);
    openModalRoot(root, trigger ?? null, doc);
}

export function closeModalById(panelId: string, doc: Document = document): void {
    const root = rootForModalPanel(panelId, doc);
    if (!root) return;
    closeModalRoot(root, doc);
}

export function initModalSystem(doc: Document = document): void {
    (window as OverlayWindow).WhyKnotModal = {
        open: (panelId: string, trigger?: Element | null) => openModalById(panelId, trigger ?? null, doc),
        close: (panelId: string) => closeModalById(panelId, doc),
    };

    doc.querySelectorAll<HTMLElement>('[data-modal-open]:not([data-wired])').forEach((trigger) => {
        trigger.setAttribute('data-wired', 'true');
        trigger.addEventListener('click', () => {
            const panelId = trigger.getAttribute('data-modal-open') ?? '';
            if (panelId) openModalById(panelId, trigger, doc);
        });
    });

    doc.querySelectorAll<HTMLElement>('[data-modal-root]:not([data-wired])').forEach((root) => {
        wireModalRoot(root, doc);
    });
}

export function openDrawerElement(drawer: HTMLElement, trigger?: Element | null, doc: Document = document): void {
    const overlayDrawer = drawer as OverlayElement;
    if (overlayDrawer.getAttribute('data-drawer-state') === 'open') return;
    ensureOverlayOutsideLandmarks(overlayDrawer, doc);
    overlayDrawer.setAttribute('data-drawer-state', 'open');
    overlayDrawer.wkTrigger = trigger ?? doc.activeElement ?? null;
    overlayDrawer.classList.add('open');
    overlayDrawer.setAttribute('aria-hidden', 'false');
    overlayDrawer.removeAttribute('inert');
    lockOverlayScroll(doc);
    setBackgroundInert(true, doc);
    focusFirstElement(overlayDrawer);
}

export function closeDrawerElement(drawer: HTMLElement, doc: Document = document): void {
    const overlayDrawer = drawer as OverlayElement;
    if (overlayDrawer.getAttribute('data-drawer-state') !== 'open') return;
    overlayDrawer.removeAttribute('data-drawer-state');
    overlayDrawer.classList.remove('open');
    overlayDrawer.setAttribute('aria-hidden', 'true');
    overlayDrawer.setAttribute('inert', '');
    unlockOverlayScroll(doc);
    setBackgroundInert(false, doc);
    const trigger = overlayDrawer.wkTrigger;
    overlayDrawer.wkTrigger = null;
    restoreFocus(trigger);
}

export function wireDrawerElement(drawer: HTMLElement, doc: Document = document): void {
    if (drawer.hasAttribute('data-wired')) return;
    drawer.setAttribute('data-wired', 'true');
    ensureOverlayOutsideLandmarks(drawer, doc);
    drawer.querySelectorAll('[data-drawer-close]').forEach((btn) => {
        btn.addEventListener('click', () => closeDrawerElement(drawer, doc));
    });
    drawer.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeDrawerElement(drawer, doc);
            return;
        }
        if (event.key === 'Tab') {
            trapFocusKeydown(event, drawer, doc);
        }
    });
}

export function initDrawerSystem(doc: Document = document): void {
    doc.querySelectorAll<HTMLElement>('[data-drawer-open]:not([data-wired])').forEach((trigger) => {
        trigger.setAttribute('data-wired', 'true');
        trigger.addEventListener('click', () => {
            const drawerId = trigger.getAttribute('data-drawer-open') ?? '';
            const drawer = doc.getElementById(drawerId);
            if (!(drawer instanceof HTMLElement)) return;
            wireDrawerElement(drawer, doc);
            openDrawerElement(drawer, trigger, doc);
        });
    });

    doc.querySelectorAll<HTMLElement>('[data-drawer]:not([data-wired])').forEach((drawer) => {
        wireDrawerElement(drawer, doc);
    });
}
