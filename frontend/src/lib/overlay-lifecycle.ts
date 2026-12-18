/* Shared overlay lifecycle helpers for Modal.astro, Drawer.astro, and CheckoutButton.astro.
   Centralizes focusable queries, reduced-motion checks, reference-counted scroll locking,
   background inert toggling, Tab focus trapping, focus restoration, and the wk-modal-root
   controller contract so overlays stay consistent without duplicated scripts. */

export const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const EXIT_MS = 180;

const BACKGROUND_LANDMARKS = 'main, footer.site-footer, nav.main-nav';

export interface WhyKnotModalApi {
    open: (panelId: string, trigger?: Element | null) => void;
    close: (panelId: string) => void;
}

declare global {
    interface Window {
        WhyKnotModal?: WhyKnotModalApi;
    }
}

const modalTriggers = new WeakMap<HTMLElement, Element | null>();

export function prefersReducedMotion(): boolean {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/* Scroll lock is reference-counted in a shared attribute so nested or
   stacked overlays restore scrolling only after the last one closes. */
export function lockScroll(): void {
    const count = Number(document.documentElement.getAttribute('data-wk-locks') ?? '0');
    document.documentElement.setAttribute('data-wk-locks', String(count + 1));
    document.documentElement.style.overflow = 'hidden';
}

export function unlockScroll(): void {
    const count = Number(document.documentElement.getAttribute('data-wk-locks') ?? '0');
    if (count <= 1) {
        document.documentElement.removeAttribute('data-wk-locks');
        document.documentElement.style.overflow = '';
    } else {
        document.documentElement.setAttribute('data-wk-locks', String(count - 1));
    }
}

/* Virtual-cursor SR users can browse behind the Tab trap without
   background inert — hide landmarks while any modal holds focus,
   skipping any landmark that contains the open modal itself. */
export function setBackgroundInert(on: boolean): void {
    const openModal = document.querySelector('[data-modal-state="open"]');
    document.querySelectorAll(BACKGROUND_LANDMARKS).forEach((el) => {
        if (on && !(openModal && el.contains(openModal))) {
            el.setAttribute('inert', '');
        } else if (!document.documentElement.hasAttribute('data-wk-locks')) {
            el.removeAttribute('inert');
        }
    });
}

export function restoreFocus(trigger: Element | null | undefined): void {
    if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
    }
}

export function trapTab(event: KeyboardEvent, container: HTMLElement): void {
    const items = Array.from(container.querySelectorAll(FOCUSABLE)).filter(
        (el): el is HTMLElement => el instanceof HTMLElement && !el.hidden && el.getClientRects().length > 0
    );
    if (items.length === 0) {
        event.preventDefault();
        container.focus({ preventScroll: true });
        return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
    }
}

export function onPageReady(callback: () => void): void {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', callback);
    } else {
        callback();
    }
    document.addEventListener('astro:page-load', callback);
}

function rootForPanel(panelId: string): HTMLElement | null {
    const panel = document.getElementById(panelId);
    if (!(panel instanceof HTMLElement)) return null;
    const root = panel.closest('[data-modal-root]');
    return root instanceof HTMLElement ? root : null;
}

function focusModalPanel(root: HTMLElement): void {
    const panel = root.querySelector('[data-modal]');
    if (!(panel instanceof HTMLElement)) return;
    const autofocus = panel.querySelector('[data-modal-autofocus]');
    const target = autofocus instanceof HTMLElement ? autofocus : panel.querySelector(FOCUSABLE);
    if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    else panel.focus({ preventScroll: true });
}

export function openModalRoot(root: HTMLElement, trigger?: Element | null): void {
    if (root.getAttribute('data-modal-state') === 'open') return;
    root.setAttribute('data-modal-state', 'open');
    modalTriggers.set(root, trigger ?? document.activeElement ?? null);
    root.hidden = false;
    lockScroll();
    setBackgroundInert(true);
    if (prefersReducedMotion()) {
        root.classList.add('open');
    } else {
        requestAnimationFrame(() => {
            if (root.getAttribute('data-modal-state') === 'open') root.classList.add('open');
        });
    }
    focusModalPanel(root);
}

export function closeModalRoot(root: HTMLElement): void {
    if (root.getAttribute('data-modal-state') !== 'open') return;
    root.removeAttribute('data-modal-state');
    root.classList.remove('open');
    if (prefersReducedMotion()) {
        root.hidden = true;
    } else {
        window.setTimeout(() => {
            if (root.getAttribute('data-modal-state') !== 'open') root.hidden = true;
        }, EXIT_MS);
    }
    unlockScroll();
    setBackgroundInert(false);
    const trigger = modalTriggers.get(root) ?? null;
    modalTriggers.delete(root);
    restoreFocus(trigger);
}

export function openModalById(panelId: string, trigger?: Element | null): void {
    const root = rootForPanel(panelId);
    if (root) openModalRoot(root, trigger ?? null);
}

export function closeModalById(panelId: string): void {
    const root = rootForPanel(panelId);
    if (root) closeModalRoot(root);
}

export function initModalController(): void {
    /* Shared controller so components with their own dialog markup
       (e.g. CheckoutButton) open and close through one contract. */
    if (!window.WhyKnotModal) {
        window.WhyKnotModal = {
            open: (panelId: string, trigger?: Element | null) => openModalById(panelId, trigger),
            close: (panelId: string) => closeModalById(panelId),
        };
    }

    document.querySelectorAll('[data-modal-open]:not([data-wired])').forEach((trigger) => {
        trigger.setAttribute('data-wired', 'true');
        trigger.addEventListener('click', () => {
            openModalById(trigger.getAttribute('data-modal-open') ?? '', trigger);
        });
    });

    /* Document-wide on purpose: any component rendering the
       wk-modal-root contract (Modal, CheckoutButton) is picked up. */
    document.querySelectorAll('[data-modal-root]:not([data-wired])').forEach((root) => {
        if (!(root instanceof HTMLElement)) return;
        root.setAttribute('data-wired', 'true');
        root.querySelector('[data-modal-overlay]')?.addEventListener('click', () => closeModalRoot(root));
        root.querySelectorAll('[data-modal-close], [data-dialog-cancel]').forEach((btn) => {
            btn.addEventListener('click', () => closeModalRoot(root));
        });
        root.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
                closeModalRoot(root);
                return;
            }
            if (event.key === 'Tab') {
                const panel = root.querySelector('[data-modal]');
                if (panel instanceof HTMLElement) trapTab(event, panel);
            }
        });
    });
}
