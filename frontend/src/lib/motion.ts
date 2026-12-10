/**
 * Centralized reduced-motion preference helpers.
 * Observes both the OS media query `(prefers-reduced-motion: reduce)` and
 * the root attribute `:root[data-motion="reduced"]`.
 */

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export type MotionPreference = 'full' | 'reduced';

export function getReducedMotion(): boolean {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
        return false;
    }

    if (document.documentElement?.getAttribute('data-motion') === 'reduced') {
        return true;
    }

    if (typeof window.matchMedia === 'function') {
        return window.matchMedia(REDUCED_MOTION_QUERY).matches;
    }

    return false;
}

export function subscribeReducedMotion(listener: (reduced: boolean) => void): () => void {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
        return () => {};
    }

    let current = getReducedMotion();
    const notify = () => {
        const next = getReducedMotion();
        if (next !== current) {
            current = next;
            listener(next);
        }
    };

    const mql = typeof window.matchMedia === 'function'
        ? window.matchMedia(REDUCED_MOTION_QUERY)
        : null;

    if (mql) {
        if (typeof mql.addEventListener === 'function') {
            mql.addEventListener('change', notify);
        } else if (typeof mql.addListener === 'function') {
            mql.addListener(notify);
        }
    }

    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && document.documentElement) {
        observer = new MutationObserver(notify);
        observer.observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['data-motion'],
        });
    }

    return () => {
        if (mql) {
            if (typeof mql.removeEventListener === 'function') {
                mql.removeEventListener('change', notify);
            } else if (typeof mql.removeListener === 'function') {
                mql.removeListener(notify);
            }
        }
        if (observer) {
            observer.disconnect();
        }
    };
}
