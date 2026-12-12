/**
 * Build-time fetch cache and single-page JSON list loader.
 *
 * Build-time data loaders run across many static pages while the API's global rate limit is
 * 100/min (docs/API.md). Each loader shares one in-flight promise per `(apiBase, fetchImpl)` pair
 * for the life of the build process and bounds sockets with `BUILD_FETCH_TIMEOUT_MS` so a
 * half-open connection never hangs a build.
 *
 * Astro-free so loaders and cache behavior stay testable without building the site.
 */

/** How long a build waits on the store before falling back. A half-open socket must not hang a build. */
export const BUILD_FETCH_TIMEOUT_MS = 5_000

export type BuildFetchLog = (line: string) => void

export type CachedBuildFetcher<T> = (
    apiBase: string,
    fetchImpl?: typeof fetch,
    log?: BuildFetchLog,
) => Promise<T | null>

const implIds = new WeakMap<typeof fetch, number>()
let nextImplId = 1

function implId(fetchImpl: typeof fetch): number {
    const existing = implIds.get(fetchImpl)
    if (existing !== undefined) return existing
    const id = nextImplId
    nextImplId += 1
    implIds.set(fetchImpl, id)
    return id
}

/**
 * Wrap a build-time loader in a per-loader process cache keyed by normalized `apiBase` and
 * `fetchImpl` identity. Empty or whitespace-only bases return `null` without calling `fetchImpl`
 * or populating the cache.
 */
export function createCachedBuildFetch<T>(
    load: (base: string, fetchImpl: typeof fetch, log: BuildFetchLog) => Promise<T | null>,
    defaultLog: BuildFetchLog = (line) => console.warn(line),
): CachedBuildFetcher<T> {
    const requests = new Map<string, Promise<T | null>>()

    return function cachedBuildFetch(
        apiBase: string,
        fetchImpl: typeof fetch = fetch,
        log: BuildFetchLog = defaultLog,
    ): Promise<T | null> {
        const base = apiBase.trim().replace(/\/+$/, '')
        if (!base) return Promise.resolve(null)
        const key = `${base}#${implId(fetchImpl)}`
        let pending = requests.get(key)
        if (!pending) {
            pending = load(base, fetchImpl, log)
            requests.set(key, pending)
        }
        return pending
    }
}

export interface CachedJsonListFetchOptions {
    /** Request path and query appended to the normalized `apiBase` (must start with `/`). */
    path: string
    /** Top-level JSON property expected to hold the array of rows. */
    field: string
    /** Requested page size; a full page logs a truncation warning. */
    pageSize: number
    /** Resource prefix used in log lines (e.g. `catalog`, `verified claims`, `newsletter archive`). */
    label: string
    /** Fallback target phrase used in log lines (e.g. `the checked-in board`, `the seed`). */
    fallback: string
    /** Expected list noun used when the JSON field is not an array (e.g. `a launch list`). */
    listNoun: string
    /** Singular item phrase used when a full page may have truncated older entries. */
    itemNoun: string
    /** When true, treat `{ ok: false }` JSON bodies as a fallback rather than a valid list. */
    rejectOkFalse?: boolean
    /** Default logger when callers omit `log`. Defaults to `console.warn`. */
    defaultLog?: BuildFetchLog
}

/**
 * Build a cached single-page JSON list loader with timeout, array validation, full-page
 * truncation warning, and `null` fallbacks.
 */
export function createCachedJsonListFetch(options: CachedJsonListFetchOptions): CachedBuildFetcher<unknown[]> {
    const {
        path,
        field,
        pageSize,
        label,
        fallback,
        listNoun,
        itemNoun,
        rejectOkFalse = false,
        defaultLog = (line) => console.warn(line),
    } = options

    return createCachedBuildFetch<unknown[]>(async (base, fetchImpl, log) => {
        try {
            const response = await fetchImpl(`${base}${path}`, {
                headers: { accept: 'application/json' },
                signal: AbortSignal.timeout(BUILD_FETCH_TIMEOUT_MS),
            })
            if (!response.ok) {
                log(`${label} read answered ${response.status}; falling back to ${fallback}`)
                return null
            }
            const body: unknown = await response.json()
            const record =
                body !== null && typeof body === 'object' ? (body as { [key: string]: unknown }) : null
            if (rejectOkFalse && record?.ok === false) {
                log(`${label} read answered ok=false; falling back to ${fallback}`)
                return null
            }
            const rows = record ? record[field] : undefined
            if (!Array.isArray(rows)) {
                log(`${label} read did not answer ${listNoun}; falling back to ${fallback}`)
                return null
            }
            if (rows.length >= pageSize) {
                log(`${label} page is full (${pageSize}); ${itemNoun} may be missing`)
            }
            return rows
        } catch (err) {
            const reason = err instanceof Error ? err.message : 'unknown error'
            log(`${label} read failed (${reason}); falling back to ${fallback}`)
            return null
        }
    }, defaultLog)
}
