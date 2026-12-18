export function initRadioGroups(): void {
    document.querySelectorAll('[data-radiogroup]:not([data-wired])').forEach((root) => {
        root.setAttribute('data-wired', 'true');

        const optionsOf = () => [...root.querySelectorAll<HTMLElement>('[data-radio-option]')];
        const isDisabled = (option: Element) =>
            option.hasAttribute('disabled') || option.getAttribute('aria-disabled') === 'true';

        const select = (next: HTMLElement | undefined, moveFocus: boolean) => {
            if (!next || isDisabled(next)) return;
            // Re-clicking the selected card is a no-op (no duplicate event).
            if (next.getAttribute('aria-checked') === 'true') {
                if (moveFocus && document.activeElement !== next) next.focus();
                return;
            }
            optionsOf().forEach((option) => {
                const on = option === next;
                option.setAttribute('aria-checked', String(on));
                option.tabIndex = on ? 0 : -1;
                option.classList.toggle('is-selected', on);
            });
            const nextValue = next.getAttribute('data-radio-value') ?? '';
            root.setAttribute('data-value', nextValue);
            const controlName = root.getAttribute('data-name') ?? '';
            root.dispatchEvent(
                new CustomEvent('wk-radio-change', { bubbles: true, detail: { name: controlName, value: nextValue } }),
            );
            if (moveFocus && document.activeElement !== next) next.focus();
        };

        const move = (current: HTMLElement, delta: number) => {
            const enabled = optionsOf().filter((option) => !isDisabled(option));
            if (enabled.length === 0) return;
            const at = enabled.indexOf(current);
            const base = at === -1 ? (delta > 0 ? -1 : 0) : at;
            select(enabled[(base + delta + enabled.length) % enabled.length], true);
        };

        const jump = (which: 'first' | 'last') => {
            const enabled = optionsOf().filter((option) => !isDisabled(option));
            if (enabled.length === 0) return;
            select(which === 'first' ? enabled[0] : enabled[enabled.length - 1], true);
        };

        optionsOf().forEach((option) => {
            option.addEventListener('click', () => {
                select(option, false);
            });
            option.addEventListener('keydown', (event) => {
                const keyEvent = event as KeyboardEvent;
                if (keyEvent.key === 'ArrowRight' || keyEvent.key === 'ArrowDown') {
                    keyEvent.preventDefault();
                    move(option, 1);
                } else if (keyEvent.key === 'ArrowLeft' || keyEvent.key === 'ArrowUp') {
                    keyEvent.preventDefault();
                    move(option, -1);
                } else if (keyEvent.key === 'Home') {
                    keyEvent.preventDefault();
                    jump('first');
                } else if (keyEvent.key === 'End') {
                    keyEvent.preventDefault();
                    jump('last');
                }
            });
        });
    });
}

export function bootRadioGroups(): void {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initRadioGroups);
    } else {
        initRadioGroups();
    }
    document.addEventListener('astro:page-load', initRadioGroups);
}
