export function resolveInitialWatching(initialWatching: boolean, storedValue: string | null): boolean {
    if (storedValue === 'true') return true;
    if (storedValue === 'false') return false;
    return initialWatching;
}

export function computeWatchCount(initialCount: number, initialWatching: boolean, watching: boolean): number {
    const safeInitial = Number.isFinite(initialCount) ? Math.max(0, Math.trunc(initialCount)) : 0;
    if (watching === initialWatching) return safeInitial;
    return watching ? safeInitial + 1 : Math.max(0, safeInitial - 1);
}
