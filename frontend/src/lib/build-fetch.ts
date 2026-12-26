/**
 * Build-time fetch caching, timeout handling, and single-page JSON array loading.
 *
 * Static pages ask for store-backed lists from many routes during a single Astro build, while the
 * API enforces a global rate limit. This module deduplicates in-flight promises per normalized API
 * base and `fetch` implementation, bounds every request with a shared timeout, and keeps all
 * build-time fetch helpers Astro-free so `node:test` suites run without a site build.
 */

/** How long a build waits on the store before falling back. A half-open socket must not hang a build. */
export const BUILD_FETCH_TIMEOUT_MS = 5_000

export type BuildFetchLog = (line: string) => void

export interface JsonArrayMessages {
    httpError: (status: number) => string
    okFalse?: string
    invalidBody: string
    pageFull: (pageSize: number) => string
    requestFailed: (reason: string) => string
}

export interface JsonArrayLoadOptions {
    path: string
    field: string
    pageSize: number
    offset?: number
    /** A paged caller shares one signal so its timeout covers the whole read. */
    signal?: AbortSignal
    /** A paged caller reports truncation once at its page cap instead of on every full page. */
    warnOnFullPage?: boolean
    rejectOkFalse?: boolean
    messages: JsonArrayMessages
}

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

/** Trim surrounding whitespace and trailing slashes from an API base URL. */
export function normalizeApiBase(apiBase: string): string {
    return apiBase.trim().replace(/\/+$/, '')
}

/**
 * Create a process-scoped cached fetcher keyed by normalized base URL and `fetchImpl` identity.
 * Returns `null` without calling the loader when the normalized base URL is empty.
 */
export function createCachedBuildFetcher<T>(
    loader: (base: string, fetchImpl: typeof fetch, log: BuildFetchLog) => Promise<T | null>,
    defaultLog: BuildFetchLog = (line) => console.warn(line)
): (apiBase: string, fetchImpl?: typeof fetch, log?: BuildFetchLog) => Promise<T | null> {
    const requests = new Map<string, Promise<T | null>>()
    return (
        apiBase: string,
        fetchImpl: typeof fetch = fetch,
        log: BuildFetchLog = defaultLog
    ): Promise<T | null> => {
        const base = normalizeApiBase(apiBase)
        if (!base) return Promise.resolve(null)
        const key = `${base}#${implId(fetchImpl)}`
        let pending = requests.get(key)
        if (!pending) {
            pending = loader(base, fetchImpl, log)
            requests.set(key, pending)
        }
        return pending
    }
}

/**
 * Fetch a single page of a JSON array endpoint. Returns `null` (never throws) on HTTP errors,
 * invalid payloads, optional `body.ok === false` responses, or network/timeout failures.
 */
export async function loadJsonArrayPage(
    base: string,
    fetchImpl: typeof fetch,
    log: BuildFetchLog,
    options: JsonArrayLoadOptions
): Promise<unknown[] | null> {
    const { path, field, pageSize, offset = 0, signal, warnOnFullPage = true, rejectOkFalse = false, messages } = options
    try {
        const response = await fetchImpl(`${base}${path}?limit=${pageSize}${offset ? `&offset=${offset}` : ''}`, {
            headers: { accept: 'application/json' },
            signal: signal ?? AbortSignal.timeout(BUILD_FETCH_TIMEOUT_MS),
        })
        if (!response.ok) {
            log(messages.httpError(response.status))
            return null
        }
        const parsed: unknown = await response.json()
        const body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
        if (rejectOkFalse && body?.ok === false) {
            if (messages.okFalse) log(messages.okFalse)
            return null
        }
        const rows = body?.[field]
        if (!Array.isArray(rows)) {
            log(messages.invalidBody)
            return null
        }
        if (warnOnFullPage && rows.length >= pageSize) {
            log(messages.pageFull(pageSize))
        }
        return rows
    } catch (err) {
        const reason = err instanceof Error ? err.message : 'unknown error'
        log(messages.requestFailed(reason))
        return null
    }
}
