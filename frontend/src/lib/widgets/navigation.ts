export function syncThemeToggles(): void {
    const current = document.documentElement.getAttribute('data-theme');
    const dark = current === 'dark';
    document.querySelectorAll('[data-theme-toggle]').forEach((other) => {
        other.setAttribute('aria-pressed', String(dark));
        other.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
    });
}

export function initProductNav(): void {
    const btn = document.querySelector('[data-menu-btn]');
    const panel = document.querySelector('[data-mobile-nav]');
    if (!(btn instanceof HTMLButtonElement) || !(panel instanceof HTMLElement)) return;
    // Re-runs on astro:page-load — wire once (see data-wired guards below).
    if (btn.hasAttribute('data-nav-wired')) {
        syncThemeToggles();
        return;
    }
    btn.setAttribute('data-nav-wired', 'true');

    const setOpen = (open: boolean) => {
        btn.setAttribute('aria-expanded', String(open));
        btn.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
        panel.setAttribute('aria-hidden', String(!open));
    };

    btn.addEventListener('click', () => {
        setOpen(btn.getAttribute('aria-expanded') !== 'true');
    });
    document.addEventListener('keydown', (event) => {
        if ((event as KeyboardEvent).key === 'Escape') {
            if (panel.getAttribute('aria-hidden') !== 'false') return;
            setOpen(false);
            btn.focus();
        }
    });
    panel.querySelectorAll('a:not([aria-disabled="true"]), [data-mobile-search-trigger]').forEach((item) => {
        item.addEventListener('click', () => setOpen(false));
    });

    const nav = btn.closest('.main-nav');
    const onScroll = () => {
        if (!(nav instanceof HTMLElement)) return;
        nav.classList.toggle('nav-scrolled', window.scrollY > 24);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    document.querySelectorAll('[data-theme-toggle]:not([data-wired])').forEach((toggle) => {
        toggle.setAttribute('data-wired', 'true');
        toggle.addEventListener('click', () => {
            const current = document.documentElement.getAttribute('data-theme');
            const next = current === 'dark' ? 'light' : 'dark';
            document.documentElement.setAttribute('data-theme', next);
            syncThemeToggles();
            try {
                localStorage.setItem('theme', next);
            } catch {
                /* storage unavailable — theme still applies for session */
            }
        });
    });
    syncThemeToggles();
}

export function bootProductNav(): void {
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initProductNav);
    } else {
        initProductNav();
    }
    document.addEventListener('astro:page-load', initProductNav);
}
