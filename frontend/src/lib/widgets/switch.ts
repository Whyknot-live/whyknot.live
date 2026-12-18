export function initSwitches(): void {
    document.querySelectorAll('[data-switch]:not([data-switch-wired])').forEach((el) => {
        const btn = el as HTMLButtonElement;
        btn.setAttribute('data-switch-wired', 'true');
        btn.addEventListener('click', () => {
            if (btn.disabled) return;
            const next = btn.getAttribute('aria-checked') !== 'true';
            btn.setAttribute('aria-checked', String(next));
            btn.dispatchEvent(
                new CustomEvent('wk-switch-change', { bubbles: true, detail: { id: btn.id, checked: next } }),
            );
        });
    });
}

export function bootSwitches(): void {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initSwitches);
    } else {
        initSwitches();
    }
    document.addEventListener('astro:page-load', initSwitches);
}
