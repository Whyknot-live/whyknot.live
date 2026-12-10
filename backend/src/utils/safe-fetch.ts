import { lookup } from 'node:dns/promises'
import {
    normalizeUrl,
    isBlockedHostname,
    isPrivateIp,
    SCRAPE_TIMEOUT_MS
} from './submit'

export const DEFAULT_MAX_REDIRECTS = 5

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

export type SafeFetchErrorCode =
    | 'invalid_url'
    | 'blocked_host'
    | 'dns_unreachable'
    | 'timeout'
    | 'too_many_redirects'
    | 'redirect_loop'
    | 'invalid_redirect'
    | 'unreachable'

export class SafeFetchError extends Error {
    readonly code: SafeFetchErrorCode

    constructor(code: SafeFetchErrorCode, message?: string, options?: { cause?: unknown }) {
        super(message ?? code, options)
        this.name = 'SafeFetchError'
        this.code = code
    }
}

export type LookupAddress = { address: string; family: number }
export type LookupFn = (hostname: string, options: { all: true }) => Promise<LookupAddress[]>
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>

export interface SafeFetchOptions {
    headers?: RequestInit['headers']
    timeoutMs?: number
    maxRedirects?: number
    /** Override fetch implementation (intended for unit testing). */
    fetchImpl?: FetchFn
    /** Override DNS lookup implementation (intended for unit testing). */
    lookupImpl?: LookupFn
}

export interface SafeFetchResult {
    response: Response
    finalUrl: string
    redirectCount: number
}

async function cancelBodyQuietly(res: Response): Promise<void> {
    if (!res.body) {
        return
    }
    try {
        await res.body.cancel()
    } catch {
        // Ignore cancellation errors on already-closed streams.
    }
}

/**
 * Normalize a target URL, verify its scheme is http(s), check hostname/IP blocklists,
 * and resolve DNS to ensure no resolved IP address is private or loopback.
 */
async function validateTargetUrl(rawUrl: string, lookupImpl: LookupFn): Promise<string> {
    let normalized: string
    try {
        normalized = normalizeUrl(rawUrl)
    } catch (err) {
        throw new SafeFetchError('invalid_url', 'invalid_url', { cause: err })
    }

    const parsed = new URL(normalized)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new SafeFetchError('invalid_url')
    }

    const hostname = parsed.hostname
    const bareHostname = hostname.replace(/^\[|\]$/g, '')

    if (isBlockedHostname(hostname) || isPrivateIp(bareHostname)) {
        throw new SafeFetchError('blocked_host')
    }

    let records: LookupAddress[]
    try {
        records = await lookupImpl(bareHostname, { all: true })
    } catch (err) {
        throw new SafeFetchError('dns_unreachable', 'dns_unreachable', { cause: err })
    }

    if (!records.length || records.some((r) => isPrivateIp(r.address))) {
        throw new SafeFetchError('blocked_host')
    }

    return normalized
}

/**
 * Perform an outbound HTTP(S) GET fetch with manual redirect handling and per-hop
 * SSRF validation (scheme, hostname, DNS IP checks) under a single timeout budget.
 */
export async function safeFetch(
    targetUrl: string,
    options: SafeFetchOptions = {}
): Promise<SafeFetchResult> {
    const {
        headers,
        timeoutMs = SCRAPE_TIMEOUT_MS,
        maxRedirects = DEFAULT_MAX_REDIRECTS,
        fetchImpl = (input, init) => fetch(input, init),
        lookupImpl = (hostname, opts) => lookup(hostname, opts)
    } = options

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
        let currentUrl = await validateTargetUrl(targetUrl, lookupImpl)
        const visited = new Set<string>([currentUrl])
        let redirectCount = 0

        for (;;) {
            if (controller.signal.aborted) {
                throw new SafeFetchError('timeout')
            }

            let res: Response
            try {
                res = await fetchImpl(currentUrl, {
                    signal: controller.signal,
                    redirect: 'manual',
                    headers
                })
            } catch (err) {
                if (
                    controller.signal.aborted ||
                    (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'))
                ) {
                    throw new SafeFetchError('timeout', 'timeout', { cause: err })
                }
                throw new SafeFetchError('unreachable', 'unreachable', { cause: err })
            }

            if (!REDIRECT_STATUSES.has(res.status)) {
                return {
                    response: res,
                    finalUrl: currentUrl,
                    redirectCount
                }
            }

            // Always drain/cancel intermediate 3xx response bodies so sockets are not leaked.
            await cancelBodyQuietly(res)

            const rawLocation = res.headers.get('location')
            const location = rawLocation?.trim() ?? ''
            if (!location || /[\r\n\0]/.test(location)) {
                throw new SafeFetchError('invalid_redirect', 'Missing or malformed redirect Location header')
            }

            let resolved: URL
            try {
                resolved = new URL(location, currentUrl)
            } catch (err) {
                throw new SafeFetchError('invalid_redirect', 'Malformed redirect Location URL', { cause: err })
            }

            if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
                throw new SafeFetchError('invalid_redirect', `Blocked redirect scheme: ${resolved.protocol}`)
            }

            let nextUrl: string
            try {
                nextUrl = normalizeUrl(resolved.toString())
            } catch (err) {
                throw new SafeFetchError('invalid_redirect', 'Invalid normalized redirect URL', { cause: err })
            }

            if (visited.has(nextUrl)) {
                throw new SafeFetchError('redirect_loop')
            }

            redirectCount += 1
            if (redirectCount > maxRedirects) {
                throw new SafeFetchError('too_many_redirects')
            }

            if (controller.signal.aborted) {
                throw new SafeFetchError('timeout')
            }

            currentUrl = await validateTargetUrl(nextUrl, lookupImpl)
            visited.add(currentUrl)
        }
    } finally {
        clearTimeout(timer)
    }
}
