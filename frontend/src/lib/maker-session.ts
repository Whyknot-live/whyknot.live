/**
 * Maker session storage.
 *
 * When a listing is submitted the backend hands back one edit token, scoped to
 * that listing. It is the only credential that can edit the listing, so the
 * browser keeps it and sends it back as a bearer token on PATCH. It stays in
 * this browser and travels nowhere else.
 */

export const MAKER_SESSION_KEY_PREFIX = 'whyknot:maker-session:';

/** The slice of the Web Storage API this module needs. */
export type SessionStorage = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
};

export function makerSessionKey(slug: string): string {
    return `${MAKER_SESSION_KEY_PREFIX}${slug}`;
}

function browserStorage(): SessionStorage | null {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
}

export function saveMakerSession(
    slug: string,
    token: string,
    storage: SessionStorage | null = browserStorage()
): void {
    if (!storage) return;
    try {
        storage.setItem(makerSessionKey(slug), token);
    } catch {
        // Private mode or a full quota: the listing still works, editing does not.
    }
}

export function readMakerSession(
    slug: string,
    storage: SessionStorage | null = browserStorage()
): string | null {
    if (!storage) return null;
    try {
        return storage.getItem(makerSessionKey(slug));
    } catch {
        return null;
    }
}

/**
 * Extract an edit key from a URL fragment (`#key=<token>` or `#foo=1&key=<token>`).
 * Fragments stay in the browser and are never sent to the server or access logs.
 */
export function extractEditKeyFromHash(hash: string): string | null {
    const raw = hash.startsWith('#') ? hash.slice(1) : hash;
    if (!raw) return null;
    const params = new URLSearchParams(raw);
    const key = params.get('key')?.trim() ?? '';
    return key.length > 0 ? key : null;
}

/**
 * Strip the `#key=` parameter from a URL string while preserving path, query,
 * and any unrelated fragment parameters.
 */
export function stripKeyFromUrl(href: string): string {
    const hashIndex = href.indexOf('#');
    if (hashIndex === -1) return href;
    const base = href.slice(0, hashIndex);
    const rawHash = href.slice(hashIndex + 1);
    const params = new URLSearchParams(rawHash);
    if (!params.has('key')) return href;
    params.delete('key');
    const remaining = params.toString();
    return remaining ? `${base}#${remaining}` : base;
}

/**
 * Build a portable edit link with the edit key in the URL fragment so the
 * credential never travels in query strings or server access logs.
 */
export function buildPortableEditUrl(origin: string, slug: string, token: string): string {
    const cleanOrigin = origin.replace(/\/+$/, '');
    return `${cleanOrigin}/edit?slug=${encodeURIComponent(slug)}#key=${encodeURIComponent(token)}`;
}
