/**
 * Watches on a site profile, from the browser.
 *
 * There are no accounts (`GOAL.md:26-30`), so a visitor is a device key: 32 random hex characters
 * this browser mints once and keeps in `localStorage`. It is not a cookie, it is not derived from
 * anything about the person, and it is sent only to count a watch and remember the alert choices on
 * it. The privacy and cookie pages name it for that reason.
 *
 * Every count on screen is the server's. `WatchButton.astro` used to add one to a number the page
 * was built with, which is the fabricated-count bug `GOAL.md` forbids; nothing here computes a
 * count, it only reads one.
 */

export const DEVICE_KEY_STORAGE = 'whyknot_device_key';
export const WATCH_HEADER = 'X-Watch-Key';

/** The same bounds the server enforces (`backend/src/utils/watches.ts`). */
const DEVICE_KEY_MIN = 16;
const DEVICE_KEY_MAX = 64;

export type WatchAlertKey = 'reviews' | 'score' | 'verification' | 'digest';
export type WatchAlerts = Record<WatchAlertKey, boolean>;

/** The server's defaults for a new watch (`backend/src/utils/watches.ts`). */
export const DEFAULT_ALERTS: WatchAlerts = {
    reviews: true,
    score: true,
    verification: true,
    digest: false,
};

export type WatchState = {
    count: number;
    watching: boolean;
    alerts: WatchAlerts;
    /** Present only when this watch carries an alert email (the address itself never comes back). */
    alertEmailConfirmed?: boolean;
    alertEmailState?: 'pending' | 'confirmed';
};

export type WatchRead =
    { kind: 'ok'; state: WatchState } | { kind: 'unavailable' } | { kind: 'failed'; status: number };

export type WatchWrite =
    | { kind: 'ok'; state: WatchState }
    | { kind: 'unavailable' }
    | { kind: 'invalid'; reason: string }
    | { kind: 'failed'; status: number };

/** The slice of Web Storage this module needs; a test passes a plain object. */
export type WatchStorage = {
    getItem(key: string): string | null;
    setItem(key: string, value: string): void;
};

function browserStorage(): WatchStorage | null {
    if (typeof localStorage === 'undefined') return null;
    return localStorage;
}

/** What the server would accept as a key. Exported because the components gate on it. */
export function isValidDeviceKey(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    const key = value.trim();
    return key.length >= DEVICE_KEY_MIN && key.length <= DEVICE_KEY_MAX && /^[A-Za-z0-9_-]+$/.test(key);
}

/**
 * A new key: 16 random bytes as hex. `crypto.getRandomValues` is the only source used, because a
 * guessable key would let one visitor read another's watch choices. A browser without it gets
 * `null`, and the page tells the visitor it cannot save a watch there rather than inventing a key.
 */
export function newDeviceKey(source: Crypto | null = globalThis.crypto): string | null {
    if (!source || typeof source.getRandomValues !== 'function') return null;
    const bytes = new Uint8Array(16);
    source.getRandomValues(bytes);
    return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** The key this browser already has, or null. A stored value that is not valid is ignored. */
export function readDeviceKey(storage: WatchStorage | null = browserStorage()): string | null {
    if (!storage) return null;
    try {
        const stored = storage.getItem(DEVICE_KEY_STORAGE);
        return isValidDeviceKey(stored) ? stored.trim() : null;
    } catch {
        return null;
    }
}

/**
 * The key to use, minting one when this browser has none. Storage may be disabled: the key is still
 * returned for this page's lifetime (the watch works now, it just will not be remembered), or null
 * when the browser cannot make one at all.
 */
export function ensureDeviceKey(storage: WatchStorage | null = browserStorage()): string | null {
    const existing = readDeviceKey(storage);
    if (existing) return existing;
    const minted = newDeviceKey();
    if (!minted) return null;
    if (storage) {
        try {
            storage.setItem(DEVICE_KEY_STORAGE, minted);
        } catch {
            // Private mode or a full quota: the watch works this visit, and the page says so when
            // the state does not come back.
        }
    }
    return minted;
}

export function watchesUrl(apiBase: string, slug: string): string {
    const base = apiBase.trim().replace(/\/+$/, '');
    return `${base}/api/sites/${encodeURIComponent(slug)}/watches`;
}

function isAlerts(value: unknown): value is WatchAlerts {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const raw = value as Record<string, unknown>;
    return (['reviews', 'score', 'verification', 'digest'] as const).every((key) => typeof raw[key] === 'boolean');
}

/**
 * Narrow the full answer (count plus this device's state), or null when it cannot be printed
 * honestly. A fractional or negative count is a broken server, not "nobody watches this".
 */
export function readWatchState(payload: unknown): WatchState | null {
    if (!payload || typeof payload !== 'object') return null;
    const body = payload as Record<string, unknown>;
    if (body.ok !== true) return null;
    const count = body.count;
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) return null;
    if (typeof body.watching !== 'boolean') return null;
    if (!isAlerts(body.alerts)) return null;
    const state: WatchState = { count, watching: body.watching, alerts: body.alerts };
    if (
        typeof body.alertEmailConfirmed === 'boolean' &&
        (body.alertEmailState === 'pending' || body.alertEmailState === 'confirmed')
    ) {
        state.alertEmailConfirmed = body.alertEmailConfirmed;
        state.alertEmailState = body.alertEmailState;
    }
    return state;
}

/** The keyless answer: a count and nothing else. */
export function readWatchCount(payload: unknown): number | null {
    if (!payload || typeof payload !== 'object') return null;
    const body = payload as Record<string, unknown>;
    if (body.ok !== true) return null;
    const count = body.count;
    return typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : null;
}

/** The heading for a count. Zero is not printed: "0 watching" is a reason not to click. */
export function watchCountLabel(count: number): string | null {
    if (!Number.isInteger(count) || count <= 0) return null;
    return count === 1 ? '1 watching' : `${count} watching`;
}

export interface AlertOption {
    key: WatchAlertKey;
    title: string;
    description: string;
}

/**
 * The four choices, in the visitor's words. Each describes the event it covers; reviews,
 * score and verification deliver today (email to a confirmed address), digest is marked
 * as coming later (no event/trigger yet).
 */
export const ALERT_OPTIONS: readonly AlertOption[] = [
    {
        key: 'reviews',
        title: 'New reviews',
        description: 'When someone publishes a review on this profile.',
    },
    {
        key: 'score',
        title: 'Score changes',
        description: 'When a later audit moves a score on this profile.',
    },
    {
        key: 'verification',
        title: 'Verification changes',
        description: 'When the owner claim is approved or withdrawn.',
    },
    {
        key: 'digest',
        title: 'Weekly digest',
        description: 'One weekly summary with this site and the week in launches (coming later).',
    },
];

/** The titles that are on, for a one-line summary. Empty when nothing is chosen. */
export function enabledAlerts(alerts: WatchAlerts): string[] {
    return ALERT_OPTIONS.filter((option) => alerts[option.key]).map((option) => option.title);
}

export interface ReadInput {
    apiBase: string;
    slug: string;
    deviceKey: string;
    fetchImpl?: typeof fetch;
}

/** This device's watch state and the public count. */
export async function readWatch(input: ReadInput): Promise<WatchRead> {
    const base = input.apiBase.trim();
    if (!base) return { kind: 'failed', status: 0 };
    const doFetch = input.fetchImpl ?? fetch;
    let response: Response;
    try {
        response = await doFetch(watchesUrl(base, input.slug), {
            headers: { Accept: 'application/json', [WATCH_HEADER]: input.deviceKey },
        });
    } catch {
        return { kind: 'failed', status: 0 };
    }
    if (response.status === 503) return { kind: 'unavailable' };
    if (!response.ok) return { kind: 'failed', status: response.status };
    let payload: unknown;
    try {
        payload = await response.json();
    } catch {
        return { kind: 'failed', status: response.status };
    }
    const state = readWatchState(payload);
    return state === null ? { kind: 'failed', status: response.status } : { kind: 'ok', state };
}

export interface WriteInput extends ReadInput {
    watching: boolean;
    alerts: WatchAlerts;
    /** Alert email to store (pending until confirmed); null clears it; absent leaves it untouched. */
    email?: string | null;
}

/** Save or remove this device's watch. The answer's state is the server's, never a local guess. */
export async function writeWatch(input: WriteInput): Promise<WatchWrite> {
    const base = input.apiBase.trim();
    if (!base) return { kind: 'failed', status: 0 };
    const doFetch = input.fetchImpl ?? fetch;
    let response: Response;
    try {
        response = await doFetch(watchesUrl(base, input.slug), {
            method: 'PUT',
            headers: {
                Accept: 'application/json',
                'Content-Type': 'application/json',
                [WATCH_HEADER]: input.deviceKey,
            },
            body: JSON.stringify({
                watching: input.watching,
                alerts: input.alerts,
                ...(input.email !== undefined ? { email: input.email } : {}),
            }),
        });
    } catch {
        return { kind: 'failed', status: 0 };
    }
    if (response.status === 503) return { kind: 'unavailable' };
    if (response.status === 400) {
        const payload = (await response.json().catch(() => null)) as { reason?: unknown } | null;
        const reason =
            payload && typeof payload.reason === 'string' && payload.reason.trim()
                ? payload.reason
                : 'That watch could not be saved.';
        return { kind: 'invalid', reason };
    }
    if (!response.ok) return { kind: 'failed', status: response.status };
    let payload: unknown;
    try {
        payload = await response.json();
    } catch {
        return { kind: 'failed', status: response.status };
    }
    const state = readWatchState(payload);
    return state === null ? { kind: 'failed', status: response.status } : { kind: 'ok', state };
}
