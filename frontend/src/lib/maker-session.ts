/**
 * Maker session storage.
 *
 * When a listing is submitted the backend hands back one edit token, scoped to
 * that listing. It is the only credential that can edit the listing, so the
 * browser keeps it and sends it back as a bearer token on PATCH. It stays in
 * this browser and travels nowhere else.
 */

export const MAKER_SESSION_KEY_PREFIX = 'whyknot:maker-session:';

/**
 * The slice of the Web Storage API this module needs. `removeItem`, `length` and `key` are
 * optional because reading one listing's token does not need them; the whole-store reader below
 * uses them when the storage offers them.
 */
export type SessionStorage = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
    removeItem?(key: string): void;
    readonly length?: number;
    key?(index: number): string | null;
};

export function makerSessionKey(slug: string): string {
    return `${MAKER_SESSION_KEY_PREFIX}${slug}`;
}

function browserStorage(): SessionStorage | null {
    try {
        return typeof localStorage === 'undefined' ? null : localStorage;
    } catch {
        return null;
    }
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
 * Any maker session this browser holds, and which listing it was minted for.
 *
 * The token proves WHO is asking, not which launch they own: backing someone else's launch is
 * the ordinary case (`backend/src/routes/votes.ts:3-11`). So a maker who submitted one launch can
 * boost any launch from this browser, and the boost control needs the nearest token rather than
 * the one for the page being read. The current listing wins when it has one, because that is the
 * session this person just used.
 */
export function readAnyMakerSession(
    storage: SessionStorage | null = browserStorage(),
    preferSlug?: string
): { slug: string; token: string } | null {
    if (!storage) return null;

    if (preferSlug) {
        const own = readMakerSession(preferSlug, storage);
        if (own) return { slug: preferSlug, token: own };
    }

    try {
        const total = storage.length;
        const keyAt = storage.key;
        if (typeof total !== 'number' || typeof keyAt !== 'function') return null;
        for (let index = 0; index < total; index += 1) {
            const key = keyAt.call(storage, index);
            if (!key || !key.startsWith(MAKER_SESSION_KEY_PREFIX)) continue;
            const token = storage.getItem(key);
            if (token) return { slug: key.slice(MAKER_SESSION_KEY_PREFIX.length), token };
        }
    } catch {
        return null;
    }
    return null;
}

/** Forget one listing's token. Nothing else is touched. */
export function clearMakerSession(
    slug: string,
    storage: SessionStorage | null = browserStorage()
): void {
    if (!storage?.removeItem) return;
    try {
        storage.removeItem(makerSessionKey(slug));
    } catch {
        // A storage that cannot delete still holds a token the server will refuse; no throw.
    }
}

/*
 * Maker sign-in. A listing key above edits one listing; voting, reviews and comments need this,
 * which the emailed link on /account/signin creates.
 */
export const MAKER_SIGN_IN_KEY = 'whyknot:maker-sign-in';

export type MakerSignIn = { token: string; handle: string };

/** Check a distinct disposable key without touching an existing account or listing. */
export function canStoreMakerSignIn(storage: SessionStorage | null = browserStorage()): boolean {
    if (!storage?.removeItem) return false;
    const key = `${MAKER_SIGN_IN_KEY}:probe:${Math.random().toString(36).slice(2)}`;
    try {
        if (storage.getItem(key) !== null) return false;
        storage.setItem(key, '1');
        try {
            return storage.getItem(key) === '1';
        } finally {
            storage.removeItem(key);
        }
    } catch {
        return false;
    }
}

export function saveMakerSignIn(signIn: MakerSignIn, storage: SessionStorage | null = browserStorage()): boolean {
    if (!storage) return false;
    const value = JSON.stringify(signIn);
    try {
        storage.setItem(MAKER_SIGN_IN_KEY, value);
        return storage.getItem(MAKER_SIGN_IN_KEY) === value;
    } catch {
        return false;
    }
}

export function readMakerSignIn(storage: SessionStorage | null = browserStorage()): MakerSignIn | null {
    if (!storage) return null;
    try {
        const stored = JSON.parse(storage.getItem(MAKER_SIGN_IN_KEY) ?? 'null') as Partial<MakerSignIn> | null;
        if (typeof stored?.token !== 'string' || !stored.token) return null;
        return { token: stored.token, handle: typeof stored.handle === 'string' ? stored.handle : '' };
    } catch {
        return null;
    }
}

export function clearMakerSignIn(storage: SessionStorage | null = browserStorage()): void {
    try {
        storage?.removeItem?.(MAKER_SIGN_IN_KEY);
    } catch {
        // A storage that cannot delete still holds a token the server will refuse; no throw.
    }
}

/** Every listing key this browser holds: how a maker with listings shows the handle is theirs. */
export function listListingKeys(storage: SessionStorage | null = browserStorage()): string[] {
    const keys: string[] = [];
    try {
        const total = storage?.length ?? 0;
        for (let index = 0; index < total; index += 1) {
            const name = storage?.key?.(index);
            if (!name?.startsWith(MAKER_SESSION_KEY_PREFIX)) continue;
            const token = storage?.getItem(name);
            if (token) keys.push(token);
        }
    } catch {
        return keys;
    }
    return keys.slice(0, 20);
}
