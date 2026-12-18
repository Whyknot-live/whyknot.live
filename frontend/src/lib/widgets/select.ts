export function initSelects(): void {
    const setOpen = (root: HTMLElement, willOpen: boolean) => {
        const button = root.querySelector('[data-select-btn]');
        const list = root.querySelector('[data-select-list]');
        if (!(button instanceof HTMLElement) || !(list instanceof HTMLElement)) return;
        const pending = Number(root.dataset.wkTimer || 0);
        if (pending) {
            window.clearTimeout(pending);
            root.dataset.wkTimer = '';
        }
        if (willOpen) {
            document.querySelectorAll('[data-select].open').forEach((open) => {
                if (open !== root && open instanceof HTMLElement) setOpen(open, false);
            });
            list.removeAttribute('hidden');
            // Next frame so the fade + rise transition plays on open.
            window.requestAnimationFrame(() => {
                root.classList.add('open');
            });
            button.setAttribute('aria-expanded', 'true');
        } else {
            root.classList.remove('open');
            button.setAttribute('aria-expanded', 'false');
            const hide = () => {
                if (!root.classList.contains('open')) list.setAttribute('hidden', '');
            };
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) hide();
            else root.dataset.wkTimer = String(window.setTimeout(hide, 140));
        }
    };

    const isDisabled = (option: Element): boolean => option.getAttribute('aria-disabled') === 'true';

    const optionsOf = (root: Element, includeDisabled = false): Element[] => {
        const all = [...root.querySelectorAll('[data-select-option]')];
        return includeDisabled ? all : all.filter((option) => !isDisabled(option));
    };

    const focusOption = (root: Element, index: number) => {
        const options = optionsOf(root);
        if (options.length === 0) return;
        const target = options[(index + options.length) % options.length];
        if (target instanceof HTMLElement) target.focus();
    };

    const selectedIndex = (root: Element): number => {
        const options = optionsOf(root);
        const current = root.getAttribute('data-value');
        const found = options.findIndex((option) => option.getAttribute('data-value') === current);
        return found >= 0 ? found : 0;
    };

    // Type-ahead: printable-character buffer matches option label prefixes.
    let typeBuffer = '';
    let typeTimer = 0;
    const typeAhead = (root: HTMLElement, char: string) => {
        typeBuffer = (typeBuffer + char.toLowerCase()).slice(-24);
        if (typeTimer) window.clearTimeout(typeTimer);
        typeTimer = window.setTimeout(() => {
            typeBuffer = '';
            typeTimer = 0;
        }, 500);
        const options = optionsOf(root);
        const match = options.findIndex((option) =>
            (option.getAttribute('data-label') ?? option.textContent ?? '').toLowerCase().startsWith(typeBuffer),
        );
        if (match >= 0) {
            if (!root.classList.contains('open')) setOpen(root, true);
            focusOption(root, match);
        }
    };

    const choose = (root: HTMLElement, option: Element) => {
        if (isDisabled(option)) return;
        const nextValue = option.getAttribute('data-value') ?? '';
        const nextLabel = option.getAttribute('data-label') ?? option.textContent?.trim() ?? '';
        root.setAttribute('data-value', nextValue);
        optionsOf(root).forEach((other) => {
            other.setAttribute('aria-selected', String(other === option));
        });
        const valueSlot = root.querySelector('[data-select-value]');
        if (valueSlot) valueSlot.textContent = nextLabel;
        const controlName = root.getAttribute('data-name') ?? '';
        root.dispatchEvent(
            new CustomEvent('wk-select-change', { bubbles: true, detail: { name: controlName, value: nextValue } }),
        );
        setOpen(root, false);
        const button = root.querySelector('[data-select-btn]');
        if (button instanceof HTMLElement) button.focus();
    };

    document.querySelectorAll('[data-select]:not([data-wired])').forEach((el) => {
        if (!(el instanceof HTMLElement)) return;
        const root = el;
        root.setAttribute('data-wired', 'true');
        const button = root.querySelector('[data-select-btn]');
        if (!(button instanceof HTMLButtonElement)) return;

        button.addEventListener('click', (event) => {
            event.stopPropagation();
            const willOpen = !root.classList.contains('open');
            setOpen(root, willOpen);
            if (willOpen) focusOption(root, selectedIndex(root));
        });
        button.addEventListener('keydown', (event) => {
            const keyEvent = event as KeyboardEvent;
            if (
                keyEvent.key === 'ArrowDown' ||
                keyEvent.key === 'ArrowUp' ||
                keyEvent.key === 'Enter' ||
                keyEvent.key === ' '
            ) {
                keyEvent.preventDefault();
                if (!root.classList.contains('open')) {
                    setOpen(root, true);
                    focusOption(root, selectedIndex(root));
                } else if (keyEvent.key === 'ArrowDown' || keyEvent.key === 'ArrowUp') {
                    focusOption(root, selectedIndex(root) + (keyEvent.key === 'ArrowDown' ? 1 : -1));
                }
            } else if (keyEvent.key === 'Escape' && root.classList.contains('open')) {
                keyEvent.preventDefault();
                setOpen(root, false);
            } else if (keyEvent.key.length === 1 && !keyEvent.metaKey && !keyEvent.ctrlKey && !keyEvent.altKey) {
                typeAhead(root, keyEvent.key);
            }
        });

        // Delegated option handling (covers dynamically added options,
        // e.g. sponsor availability dates rebuilt after fetch).
        root.addEventListener('click', (event) => {
            const target = event.target instanceof Element ? event.target.closest('[data-select-option]') : null;
            if (target instanceof HTMLElement && root.contains(target)) {
                event.stopPropagation();
                choose(root, target);
            }
        });
        root.addEventListener('keydown', (event) => {
            const keyEvent = event as KeyboardEvent;
            const target = keyEvent.target instanceof Element ? keyEvent.target.closest('[data-select-option]') : null;
            if (!(target instanceof HTMLElement) || !root.contains(target)) return;
            const options = optionsOf(root);
            const index = options.indexOf(target);
            if (keyEvent.key === 'ArrowDown') {
                keyEvent.preventDefault();
                focusOption(root, (index >= 0 ? index : selectedIndex(root)) + 1);
            } else if (keyEvent.key === 'ArrowUp') {
                keyEvent.preventDefault();
                focusOption(root, (index >= 0 ? index : selectedIndex(root)) - 1);
            } else if (keyEvent.key === 'Home') {
                keyEvent.preventDefault();
                focusOption(root, 0);
            } else if (keyEvent.key === 'End') {
                keyEvent.preventDefault();
                focusOption(root, options.length - 1);
            } else if (keyEvent.key === 'Enter' || keyEvent.key === ' ') {
                keyEvent.preventDefault();
                choose(root, target);
            } else if (keyEvent.key === 'Escape') {
                keyEvent.preventDefault();
                keyEvent.stopPropagation();
                setOpen(root, false);
                if (button instanceof HTMLElement) button.focus();
            } else if (keyEvent.key === 'Tab') {
                setOpen(root, false);
            } else if (keyEvent.key.length === 1 && !keyEvent.metaKey && !keyEvent.ctrlKey && !keyEvent.altKey) {
                typeAhead(root, keyEvent.key);
            }
        });
    });

    if (!document.documentElement.hasAttribute('data-wk-select-doc')) {
        document.documentElement.setAttribute('data-wk-select-doc', 'true');
        document.addEventListener('click', (event) => {
            document.querySelectorAll('[data-select].open').forEach((open) => {
                if (open instanceof HTMLElement && event.target instanceof Node && !open.contains(event.target)) {
                    setOpen(open, false);
                }
            });
        });
        document.addEventListener('keydown', (event) => {
            if ((event as KeyboardEvent).key !== 'Escape') return;
            document.querySelectorAll('[data-select].open').forEach((open) => {
                if (open instanceof HTMLElement) setOpen(open, false);
            });
        });
    }
}

export function bootSelects(): void {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initSelects);
    } else {
        initSelects();
    }
    document.addEventListener('astro:page-load', initSelects);
}
