import { useSyncExternalStore } from 'react';
import { getReducedMotion, subscribeReducedMotion } from '../../lib/motion';

const getServerSnapshot = () => false;

/**
 * React hook that tracks reduced-motion preference from both
 * `prefers-reduced-motion: reduce` and `:root[data-motion="reduced"]`.
 * Uses useSyncExternalStore for SSR-safe hydration and dynamic updates.
 */
export function useReducedMotion(): boolean {
    return useSyncExternalStore(subscribeReducedMotion, getReducedMotion, getServerSnapshot);
}

export default useReducedMotion;
