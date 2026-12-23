export function initDropdowns(): void {
    const closeAll = (except: Element | null) => {
        document.querySelectorAll('[data-dropdown].open').forEach((open) => {
            if (open !== except) {
                open.classList.remove('open');
                open.querySelector('[data-dropdown-button]')?.setAttribute('aria-expanded', 'false');
            }
        });
    };
    document.querySelectorAll('[data-dropdown]:not([data-wired])').forEach((root) => {
        root.setAttribute('data-wired', 'true');
        const button = root.querySelector('[data-dropdown-button]');
        const links = () => [...root.querySelectorAll('[data-dropdown-menu] a')];
        const setOpen = (willOpen: boolean, focusFirst: boolean) => {
            const isOpen = root.classList.contains('open');
            if (willOpen === isOpen) return;
            closeAll(willOpen ? root : null);
            root.classList.toggle('open', willOpen);
            button?.setAttribute('aria-expanded', String(willOpen));
            if (willOpen && focusFirst) {
                const first = links()[0];
                if (first instanceof HTMLElement) first.focus();
            }
        };
        button?.addEventListener('click', (event) => {
            event.stopPropagation();
            setOpen(!root.classList.contains('open'), true);
        });
        button?.addEventListener('keydown', (event) => {
            const keyEvent = event as KeyboardEvent;
            if (keyEvent.key === 'ArrowDown' || keyEvent.key === 'Enter' || keyEvent.key === ' ') {
                if (!root.classList.contains('open')) {
                    keyEvent.preventDefault();
                    setOpen(true, true);
                }
            }
        });
        root.addEventListener('keydown', (event) => {
            const keyEvent = event as KeyboardEvent;
            if (!root.classList.contains('open')) return;
            const items = links().filter((link): link is HTMLElement => link instanceof HTMLElement);
            const at = items.indexOf(document.activeElement as HTMLElement);
            if (keyEvent.key === 'Escape') {
                keyEvent.preventDefault();
                setOpen(false, false);
                if (button instanceof HTMLElement) button.focus();
            } else if (keyEvent.key === 'ArrowDown') {
                keyEvent.preventDefault();
                const next = items[(at + 1 + items.length) % items.length];
                if (next) next.focus();
            } else if (keyEvent.key === 'ArrowUp') {
                keyEvent.preventDefault();
                const prev = items[(at - 1 + items.length) % items.length];
                if (prev) prev.focus();
            } else if (keyEvent.key === 'Home') {
                keyEvent.preventDefault();
                if (items[0]) items[0].focus();
            } else if (keyEvent.key === 'End') {
                keyEvent.preventDefault();
                if (items[items.length - 1]) items[items.length - 1].focus();
            } else if (keyEvent.key === 'Tab') {
                setOpen(false, false);
            }
        });
        // Close once focus leaves the menu entirely.
        root.addEventListener('focusout', (event) => {
            const next = (event as FocusEvent).relatedTarget;
            if (!(next instanceof Node) || !root.contains(next)) setOpen(false, false);
        });
        root.querySelectorAll('[data-dropdown-menu] a').forEach((link) => {
            link.addEventListener('click', () => closeAll(null));
        });
    });
    if (!document.documentElement.hasAttribute('data-wk-dropdown-doc')) {
        document.documentElement.setAttribute('data-wk-dropdown-doc', 'true');
        document.addEventListener('click', () => closeAll(null));
        document.addEventListener('keydown', (event) => {
            if ((event as KeyboardEvent).key === 'Escape') closeAll(null);
        });
    }
}

export function bootDropdowns(): void {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initDropdowns);
    } else {
        initDropdowns();
    }
    document.addEventListener('astro:page-load', initDropdowns);
}
