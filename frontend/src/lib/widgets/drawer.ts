import {
    FOCUSABLE,
    lockScroll,
    onPageReady,
    restoreFocus,
    trapTab,
    unlockScroll,
} from '../overlay-lifecycle';

const drawerTriggers = new WeakMap<HTMLElement, Element | null>();

export function initDrawers(): void {
    const open = (drawer: HTMLElement, trigger?: Element | null) => {
        if (drawer.getAttribute('data-drawer-state') === 'open') return;
        drawer.setAttribute('data-drawer-state', 'open');
        drawerTriggers.set(drawer, trigger ?? document.activeElement ?? null);
        drawer.classList.add('open');
        drawer.setAttribute('aria-hidden', 'false');
        drawer.removeAttribute('inert');
        lockScroll();
        const target = drawer.querySelector(FOCUSABLE);
        if (target instanceof HTMLElement) target.focus({ preventScroll: true });
        else drawer.focus({ preventScroll: true });
    };

    const close = (drawer: HTMLElement) => {
        if (drawer.getAttribute('data-drawer-state') !== 'open') return;
        drawer.removeAttribute('data-drawer-state');
        drawer.classList.remove('open');
        drawer.setAttribute('aria-hidden', 'true');
        drawer.setAttribute('inert', '');
        unlockScroll();
        const trigger = drawerTriggers.get(drawer) ?? null;
        drawerTriggers.delete(drawer);
        restoreFocus(trigger);
    };

    document.querySelectorAll('[data-drawer-open]:not([data-wired])').forEach((trigger) => {
        trigger.setAttribute('data-wired', 'true');
        trigger.addEventListener('click', () => {
            const drawer = document.getElementById(trigger.getAttribute('data-drawer-open') ?? '');
            if (!(drawer instanceof HTMLElement)) return;
            open(drawer, trigger);
        });
    });

    document.querySelectorAll('[data-drawer]:not([data-wired])').forEach((drawer) => {
        if (!(drawer instanceof HTMLElement)) return;
        drawer.setAttribute('data-wired', 'true');
        drawer.querySelectorAll('[data-drawer-close]').forEach((btn) => {
            btn.addEventListener('click', () => close(drawer));
        });
        drawer.addEventListener('keydown', (event) => {
            const keyEvent = event as KeyboardEvent;
            if (keyEvent.key === 'Escape') {
                close(drawer);
                return;
            }
            if (keyEvent.key === 'Tab') trapTab(keyEvent, drawer);
        });
    });
}

export function bootDrawers(): void {
    onPageReady(initDrawers);
}
