interface DrawerElement extends HTMLElement {
    wkTrigger?: Element | null;
}

const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function lockScroll(): void {
    const count = Number(document.documentElement.getAttribute('data-wk-locks') ?? '0');
    document.documentElement.setAttribute('data-wk-locks', String(count + 1));
    document.documentElement.style.overflow = 'hidden';
}

function unlockScroll(): void {
    const count = Number(document.documentElement.getAttribute('data-wk-locks') ?? '0');
    if (count <= 1) {
        document.documentElement.removeAttribute('data-wk-locks');
        document.documentElement.style.overflow = '';
    } else {
        document.documentElement.setAttribute('data-wk-locks', String(count - 1));
    }
}

export function initDrawers(): void {
    const open = (drawer: DrawerElement, trigger?: Element | null) => {
        if (drawer.getAttribute('data-drawer-state') === 'open') return;
        drawer.setAttribute('data-drawer-state', 'open');
        drawer.wkTrigger = trigger ?? document.activeElement ?? null;
        drawer.classList.add('open');
        drawer.setAttribute('aria-hidden', 'false');
        drawer.removeAttribute('inert');
        lockScroll();
        const target = drawer.querySelector(FOCUSABLE);
        if (target instanceof HTMLElement) target.focus({ preventScroll: true });
        else drawer.focus({ preventScroll: true });
    };

    const close = (drawer: DrawerElement) => {
        if (drawer.getAttribute('data-drawer-state') !== 'open') return;
        drawer.removeAttribute('data-drawer-state');
        drawer.classList.remove('open');
        drawer.setAttribute('aria-hidden', 'true');
        drawer.setAttribute('inert', '');
        unlockScroll();
        const trigger = drawer.wkTrigger;
        drawer.wkTrigger = null;
        if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };

    const trapTab = (event: KeyboardEvent, drawer: HTMLElement) => {
        const items = Array.from(drawer.querySelectorAll(FOCUSABLE)).filter(
            (el): el is HTMLElement => el instanceof HTMLElement && !el.hidden && el.getClientRects().length > 0,
        );
        if (items.length === 0) {
            event.preventDefault();
            drawer.focus({ preventScroll: true });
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
    };

    document.querySelectorAll('[data-drawer-open]:not([data-wired])').forEach((trigger) => {
        trigger.setAttribute('data-wired', 'true');
        trigger.addEventListener('click', () => {
            const drawer = document.getElementById(trigger.getAttribute('data-drawer-open') ?? '');
            if (!(drawer instanceof HTMLElement)) return;
            open(drawer as DrawerElement, trigger);
        });
    });

    document.querySelectorAll('[data-drawer]:not([data-wired])').forEach((el) => {
        if (!(el instanceof HTMLElement)) return;
        const drawer = el as DrawerElement;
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
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDrawers);
    } else {
        initDrawers();
    }
    document.addEventListener('astro:page-load', initDrawers);
}
