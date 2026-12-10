/**
 * Shared client motion and WebGL guardrail utilities.
 *
 * Centralizes checks for `prefers-reduced-motion: reduce`, `navigator.connection.saveData`,
 * WebGL availability, and viewport/tab-visibility pause controls so animated islands
 * degrade cleanly to static content and never burn GPU cycles off-screen or in background tabs.
 */

interface NetworkInformationLike {
    saveData?: boolean;
}

interface NavigatorWithConnection extends Navigator {
    connection?: NetworkInformationLike;
}

export interface MotionLoopControllerOptions {
    target: Element;
    onResume: () => void;
    onPause: () => void;
    rootMargin?: string;
    threshold?: number | number[];
}

export interface MotionLoopController {
    start: () => void;
    isActive: () => boolean;
    destroy: () => void;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function prefersReducedMotion(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return false;
    }
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function subscribeReducedMotion(onChange: () => void): () => void {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => {};
    }
    const mediaQuery = window.matchMedia(REDUCED_MOTION_QUERY);
    if (typeof mediaQuery.addEventListener !== 'function') {
        return () => {};
    }
    mediaQuery.addEventListener('change', onChange);
    return () => {
        mediaQuery.removeEventListener('change', onChange);
    };
}

export function isSaveDataEnabled(): boolean {
    if (typeof navigator === 'undefined') {
        return false;
    }
    const connection = (navigator as NavigatorWithConnection).connection;
    return connection?.saveData === true;
}

export function hasWebGLSupport(): boolean {
    if (typeof window === 'undefined') {
        return false;
    }
    return 'WebGLRenderingContext' in window;
}

export function shouldAnimate(): boolean {
    return !prefersReducedMotion() && !isSaveDataEnabled();
}

export function shouldInitWebGL(): boolean {
    return shouldAnimate() && hasWebGLSupport();
}

/**
 * Coordinates pause/resume callbacks based on IntersectionObserver visibility,
 * `document.hidden`, and live `prefers-reduced-motion` changes.
 */
export function createMotionLoopController(
    options: MotionLoopControllerOptions
): MotionLoopController {
    const { target, onResume, onPause, rootMargin = '0px', threshold = 0 } = options;

    let inViewport = true;
    let active = false;
    let started = false;
    let destroyed = false;
    let observer: IntersectionObserver | null = null;
    let mediaQuery: MediaQueryList | null = null;

    const evaluate = () => {
        if (destroyed) return;
        const docHidden = typeof document !== 'undefined' && document.hidden;
        const canRun = inViewport && !docHidden && shouldAnimate();

        if (canRun && !active) {
            active = true;
            onResume();
        } else if (!canRun && active) {
            active = false;
            onPause();
        }
    };

    const handleVisibilityChange = () => {
        evaluate();
    };

    const handleMotionChange = () => {
        evaluate();
    };

    const start = () => {
        if (started || destroyed) return;
        started = true;

        if (typeof window !== 'undefined' && 'IntersectionObserver' in window) {
            observer = new IntersectionObserver(
                (entries) => {
                    for (const entry of entries) {
                        if (entry.target === target) {
                            inViewport = entry.isIntersecting;
                        }
                    }
                    evaluate();
                },
                { rootMargin, threshold }
            );
            observer.observe(target);
        }

        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', handleVisibilityChange);
        }

        if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
            mediaQuery = window.matchMedia(REDUCED_MOTION_QUERY);
            if (typeof mediaQuery.addEventListener === 'function') {
                mediaQuery.addEventListener('change', handleMotionChange);
            }
        }

        evaluate();
    };

    const destroy = () => {
        if (destroyed) return;
        destroyed = true;

        if (observer) {
            observer.disconnect();
            observer = null;
        }
        if (typeof document !== 'undefined') {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        }
        if (mediaQuery && typeof mediaQuery.removeEventListener === 'function') {
            mediaQuery.removeEventListener('change', handleMotionChange);
            mediaQuery = null;
        }
        if (active) {
            active = false;
            onPause();
        }
    };

    return {
        start,
        isActive: () => active,
        destroy,
    };
}
