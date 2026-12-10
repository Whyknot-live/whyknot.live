/**
 * Client-side helpers for maker-claim sessions:
 * - Handle normalization (strip leading '@' and surrounding whitespace)
 * - Resumable claim token persistence in localStorage
 * - URL query parameter parsing (?handle= and ?resume=) for static builds
 */

export const CLAIM_RESUME_STORAGE_KEY = 'whyknot:claim-resume-token';

export type ClaimStorage = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem(key: string): void;
};

function browserStorage(): ClaimStorage | null {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
}

/** Strip a single leading '@' and trim surrounding whitespace. */
export function normalizeMakerHandle(input: string): string {
    return input.trim().replace(/^@/, '');
}

export function saveClaimResumeToken(
    token: string,
    storage: ClaimStorage | null = browserStorage()
): void {
    if (!storage || !token) return;
    try {
        storage.setItem(CLAIM_RESUME_STORAGE_KEY, token);
    } catch {
        // Private browsing or storage quota exceeded: claim still works in-memory.
    }
}

export function readClaimResumeToken(
    storage: ClaimStorage | null = browserStorage()
): string | null {
    if (!storage) return null;
    try {
        const value = storage.getItem(CLAIM_RESUME_STORAGE_KEY);
        return value && value.trim() ? value.trim() : null;
    } catch {
        return null;
    }
}

export function clearClaimResumeToken(
    storage: ClaimStorage | null = browserStorage()
): void {
    if (!storage) return;
    try {
        storage.removeItem(CLAIM_RESUME_STORAGE_KEY);
    } catch {
        // Ignore storage errors on clear.
    }
}

export function readClaimQueryParams(search: string): {
    handle: string;
    resume: string;
} {
    const params = new URLSearchParams(search);
    return {
        handle: normalizeMakerHandle(params.get('handle') ?? ''),
        resume: (params.get('resume') ?? '').trim(),
    };
}
