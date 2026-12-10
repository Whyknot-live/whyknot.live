/**
 * Client-side boost state helpers for BoostButton.
 *
 * Persists local community backing under `whyknot_boost_<slug>` until
 * community accounts launch, while degrading cleanly when storage is blocked.
 */

export const BOOST_STORAGE_KEY_PREFIX = 'whyknot_boost_';

/** The slice of Web Storage needed for local boost persistence. */
export type BoostStorage = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
};

/** Minimal DOM-like button target so sync and toggle logic are unit-testable. */
export interface BoostButtonTarget {
    slug: string;
    baseBoosts: number;
    initialBoosted: boolean;
    boosted: boolean;
    disabled: boolean;
    setBoosted(boosted: boolean): void;
    setCountText(text: string): void;
    setAriaLabel(label: string): void;
    setTitle(title: string): void;
}

export function boostStorageKey(slug: string): string {
    return `${BOOST_STORAGE_KEY_PREFIX}${slug}`;
}

function browserStorage(): BoostStorage | null {
    if (typeof localStorage === 'undefined') return null;
    try {
        return localStorage;
    } catch {
        return null;
    }
}

export function readBoostState(
    slug: string,
    storage: BoostStorage | null = browserStorage()
): boolean | null {
    if (!storage) return null;
    try {
        const value = storage.getItem(boostStorageKey(slug));
        if (value === 'true') return true;
        if (value === 'false') return false;
        return null;
    } catch {
        return null;
    }
}

export function writeBoostState(
    slug: string,
    boosted: boolean,
    storage: BoostStorage | null = browserStorage()
): boolean {
    if (!storage) return false;
    try {
        if (boosted) {
            storage.setItem(boostStorageKey(slug), 'true');
        } else {
            storage.removeItem(boostStorageKey(slug));
        }
        return true;
    } catch {
        return false;
    }
}

export function computeBoostCount(
    baseBoosts: number,
    boosted: boolean,
    initialBoosted = false
): number {
    const safeBase = Number.isFinite(baseBoosts) ? Math.max(0, Math.floor(baseBoosts)) : 0;
    const delta = (boosted ? 1 : 0) - (initialBoosted ? 1 : 0);
    return Math.max(0, safeBase + delta);
}

export function formatBoostCount(count: number): string {
    const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
    return safeCount.toLocaleString('en-US');
}

export function boostAriaLabel(slug: string, boosted: boolean, disabled = false): string {
    if (disabled) return `Boost ${slug}: opens on launch day`;
    return boosted ? `Remove boost for ${slug}` : `Boost ${slug}`;
}

export function boostTitle(boosted: boolean, disabled = false): string {
    if (disabled) return 'Backing opens on launch day';
    return boosted ? 'Boosted on this device (click to remove)' : 'Boost this launch';
}

export function boostToastMessage(boosted: boolean): { message: string; tone: 'success' | 'info' } {
    if (boosted) {
        return {
            message: 'Boost saved on this device. Syncs when accounts open.',
            tone: 'success',
        };
    }
    return {
        message: 'Boost removed on this device.',
        tone: 'info',
    };
}

export function syncBoostTarget(target: BoostButtonTarget, boosted: boolean): void {
    const effectiveBoosted = target.disabled ? target.initialBoosted : boosted;
    target.boosted = effectiveBoosted;
    target.setBoosted(effectiveBoosted);
    const nextCount = computeBoostCount(target.baseBoosts, effectiveBoosted, target.initialBoosted);
    target.setCountText(formatBoostCount(nextCount));
    target.setAriaLabel(boostAriaLabel(target.slug, effectiveBoosted, target.disabled));
    target.setTitle(boostTitle(effectiveBoosted, target.disabled));
}

export function syncBoostTargets(
    targets: readonly BoostButtonTarget[],
    slug: string,
    boosted: boolean
): void {
    for (const target of targets) {
        if (target.slug !== slug || target.disabled) continue;
        syncBoostTarget(target, boosted);
    }
}

export function toggleBoostForSlug(
    trigger: BoostButtonTarget,
    allTargets: readonly BoostButtonTarget[],
    storage: BoostStorage | null = browserStorage()
): { changed: boolean; boosted: boolean; persisted: boolean } {
    if (trigger.disabled) {
        return { changed: false, boosted: trigger.boosted, persisted: false };
    }

    const nextBoosted = !trigger.boosted;
    syncBoostTargets(allTargets, trigger.slug, nextBoosted);
    const persisted = writeBoostState(trigger.slug, nextBoosted, storage);
    return { changed: true, boosted: nextBoosted, persisted };
}
