export function initAccordions(): void {
    document.querySelectorAll('[data-accordion-item]:not([data-wired])').forEach((item) => {
        item.setAttribute('data-wired', 'true');
        const btn = item.querySelector('[data-acc-btn]');
        const panel = item.querySelector('[data-acc-panel]');
        if (!(btn instanceof HTMLElement) || !(panel instanceof HTMLElement)) return;

        const isOpen = () => btn.getAttribute('aria-expanded') === 'true';

        const CLOSE_MS = 220;
        const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        const scheduleHide = (targetItem: Element) => {
            const targetPanel = targetItem.querySelector('[data-acc-panel]');
            const targetBtn = targetItem.querySelector('[data-acc-btn]');
            if (!(targetPanel instanceof HTMLElement)) return;
            const stillClosed = () => targetBtn?.getAttribute('aria-expanded') !== 'true';
            if (reduceMotion()) {
                if (stillClosed()) targetPanel.hidden = true;
            } else {
                window.setTimeout(() => {
                    if (stillClosed()) targetPanel.hidden = true;
                }, CLOSE_MS);
            }
        };

        const setOpen = (willOpen: boolean) => {
            if (willOpen) {
                const group = item.getAttribute('data-group');
                if (group) {
                    document
                        .querySelectorAll(`[data-accordion-item][data-group="${CSS.escape(group)}"]`)
                        .forEach((sibling) => {
                            if (sibling !== item && sibling instanceof HTMLElement) {
                                sibling.querySelector('[data-acc-btn]')?.setAttribute('aria-expanded', 'false');
                                sibling.removeAttribute('data-open');
                                scheduleHide(sibling);
                            }
                        });
                }
                panel.hidden = false;
                btn.setAttribute('aria-expanded', 'true');
                item.setAttribute('data-open', 'true');
            } else {
                btn.setAttribute('aria-expanded', 'false');
                item.removeAttribute('data-open');
                // visibility:hidden drops tabbability instantly; hidden
                // removes it from AT trees after the exit plays.
                scheduleHide(item);
            }
        };

        if (isOpen()) {
            panel.hidden = false;
            item.setAttribute('data-open', 'true');
        }

        btn.addEventListener('click', () => {
            setOpen(!isOpen());
        });

        item.addEventListener('keydown', (event) => {
            if ((event as KeyboardEvent).key === 'Escape' && isOpen()) {
                setOpen(false);
                btn.focus();
            }
        });
    });
}

export function bootAccordions(): void {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAccordions);
    } else {
        initAccordions();
    }
    document.addEventListener('astro:page-load', initAccordions);
}
