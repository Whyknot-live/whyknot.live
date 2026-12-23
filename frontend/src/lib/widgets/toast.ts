export interface WhyKnotToastApi {
    show: (message: string, tone?: string) => void;
}

declare global {
    interface Window {
        WhyKnotToast?: WhyKnotToastApi;
    }
}

export function initToasts(): void {
    if (!window.WhyKnotToast) {
        const show = (message: string, tone?: string) => {
            const host = document.querySelector('[data-toasts]');
            if (!(host instanceof HTMLElement)) return;
            const el = document.createElement('div');
            el.className = 'toast';
            if (tone) el.dataset.tone = tone;
            el.textContent = message;
            host.appendChild(el);
            window.setTimeout(() => el.remove(), 4200);
            while (host.children.length > 3) host.firstElementChild?.remove();
        };
        window.WhyKnotToast = { show };
    }
    const { show } = window.WhyKnotToast;
    document.querySelectorAll('[data-toast]:not([data-wired])').forEach((trigger) => {
        trigger.setAttribute('data-wired', 'true');
        trigger.addEventListener('click', () => {
            show(trigger.getAttribute('data-toast') ?? '', trigger.getAttribute('data-toast-tone') ?? undefined);
        });
    });
}

export function bootToasts(): void {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initToasts);
    } else {
        initToasts();
    }
    document.addEventListener('astro:page-load', initToasts);
}
