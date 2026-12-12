/**
 * Shared overlay lifecycle helpers used by Modal.astro and Drawer.astro.
 * Scroll locking is reference-counted via the `data-wk-locks` attribute on
 * `document.documentElement` so nested or stacked overlays restore scrolling
 * only after the last overlay closes.
 */

export const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const SCROLL_LOCK_ATTR = 'data-wk-locks';

const triggerMap = new WeakMap<Element, Element | null>();

export function lockScroll(root: HTMLElement = document.documentElement): void {
    const count = Number(root.getAttribute(SCROLL_LOCK_ATTR) ?? '0');
    root.setAttribute(SCROLL_LOCK_ATTR, String(count + 1));
    root.style.overflow = 'hidden';
}

export function unlockScroll(root: HTMLElement = document.documentElement): void {
    const count = Number(root.getAttribute(SCROLL_LOCK_ATTR) ?? '0');
    if (count <= 1) {
        root.removeAttribute(SCROLL_LOCK_ATTR);
        root.style.overflow = '';
    } else {
        root.setAttribute(SCROLL_LOCK_ATTR, String(count - 1));
    }
}

export function saveTrigger(
    overlay: Element,
    trigger?: Element | null,
    doc: Document = document
): void {
    triggerMap.set(overlay, trigger ?? doc.activeElement ?? null);
}

export function restoreTrigger(overlay: Element): void {
    const trigger = triggerMap.get(overlay) ?? null;
    triggerMap.delete(overlay);
    if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
    }
}

export function trapTab(
    event: KeyboardEvent,
    container: HTMLElement,
    doc: Document = document
): void {
    const items = Array.from(container.querySelectorAll(FOCUSABLE)).filter(
        (el): el is HTMLElement =>
            el instanceof HTMLElement && !el.hidden && el.getClientRects().length > 0
    );
    if (items.length === 0) {
        event.preventDefault();
        container.focus({ preventScroll: true });
        return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && doc.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}

export function onPageReady(callback: () => void, doc: Document = document): void {
    if (doc.readyState === 'loading') {
        doc.addEventListener('DOMContentLoaded', callback);
    } else {
        callback();
    }
    doc.addEventListener('astro:page-load', callback);
}
