import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import { getClientAddress } from '../utils/request'
import { apiLogger } from '../utils/logger'
import { runScreenerAudit, type ScreenerAuditResult } from '../utils/screener'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { SITE_SCANS_COLLECTION, persistSiteScan, type SiteScansCollection } from '../utils/sites'

/** A scan is a 5-second answer; a store that hangs must not hold it longer than this. */
const STORE_TIMEOUT_MS = 5000
const MAX_CACHE_ENTRIES = 500

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms)
    })
    return Promise.race([work, timeout]).finally(() => {
        if (timer) clearTimeout(timer)
    })
}

export interface ScreenerCollection extends SiteScansCollection {
    findOne(
        filter: Record<string, unknown>,
        options?: { projection?: Record<string, 0 | 1> }
    ): Promise<{ latestAudit?: unknown } | null>
}

export interface ScreenerDb {
    collection(name: string): ScreenerCollection
}

export interface ScreenerDeps {
    db: () => Promise<ScreenerDb>
    runAudit?: (url: string) => Promise<ScreenerAuditResult>
    scanCache?: Map<string, ScreenerAuditResult>
    domainLatestScan?: Map<string, string>
}

const defaultDeps: ScreenerDeps = {
    db: async () => {
        const env = validateEnv()
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
        return getDb() as unknown as ScreenerDb
    },
    runAudit: runScreenerAudit,
}

function isStoredAudit(value: unknown): value is ScreenerAuditResult {
    if (!value || typeof value !== 'object') return false
    const candidate = value as Record<string, unknown>
    return (
        typeof candidate.scanId === 'string' &&
        candidate.scanId.length > 0 &&
        typeof candidate.url === 'string' &&
        typeof candidate.domain === 'string' &&
        typeof candidate.scores === 'object' &&
        candidate.scores !== null &&
        typeof candidate.metrics === 'object' &&
        candidate.metrics !== null &&
        typeof candidate.security === 'object' &&
        candidate.security !== null &&
        Array.isArray(candidate.techStack) &&
        Array.isArray(candidate.findings)
    )
}

const scanSchema = z.object({
    url: z.string().trim().min(1).max(2048)
})

// Rate limiting (10 scans per 5 minutes per IP)
type RateEntry = { count: number; expiresAt: number }
const RATE_WINDOW_MS = 5 * 60 * 1000
const MAX_SCANS_PER_WINDOW = 10

export function createScreenerRouter(deps: ScreenerDeps = defaultDeps) {
    const router = new Hono()
    const runAudit = deps.runAudit ?? runScreenerAudit
    const scanCache = deps.scanCache ?? new Map<string, ScreenerAuditResult>()
    const domainLatestScan = deps.domainLatestScan ?? new Map<string, string>()
    const rateMap = new Map<string, RateEntry>()

    function cacheAudit(audit: ScreenerAuditResult) {
        scanCache.set(audit.scanId, audit)
        domainLatestScan.set(audit.domain.toLowerCase().replace(/\.+$/, ''), audit.scanId)
        if (scanCache.size > MAX_CACHE_ENTRIES) {
            const firstKey = scanCache.keys().next().value
            if (firstKey) scanCache.delete(firstKey)
        }
    }

    /**
     * A completed scan becomes one stored listing (backend/src/utils/sites.ts).
     *
     * Failure is logged and swallowed on purpose: the visitor's audit is already real, and a
     * database outage is not a reason to answer a scan with an error.
     */
    async function storeCompletedScan(audit: ScreenerAuditResult): Promise<void> {
        try {
            const db = await deps.db()
            const stored = await withTimeout(
                persistSiteScan(db.collection(SITE_SCANS_COLLECTION), audit, new Date()),
                STORE_TIMEOUT_MS
            )
            if (!stored) {
                apiLogger.warn('Screener scan not stored', { scanId: audit.scanId })
            }
        } catch (err: unknown) {
            apiLogger.warn('Screener scan not stored', {
                scanId: audit.scanId,
                error: err instanceof Error ? err.message : 'unknown_error',
            })
        }
    }

    async function loadStoredAudit(
        filter: Record<string, unknown>,
        context: Record<string, unknown>
    ): Promise<ScreenerAuditResult | null> {
        try {
            const db = await deps.db()
            const doc = await withTimeout(
                db.collection(SITE_SCANS_COLLECTION).findOne(filter, { projection: { latestAudit: 1 } }),
                STORE_TIMEOUT_MS
            )
            if (!doc || !isStoredAudit(doc.latestAudit)) {
                return null
            }
            return doc.latestAudit
        } catch (err: unknown) {
            apiLogger.warn('Screener report fallback query failed', {
                ...context,
                error: err instanceof Error ? err.message : 'unknown_error',
            })
            return null
        }
    }

    function checkRateLimit(ip: string): { allowed: boolean; remaining: number; resetAt: number } {
        const now = Date.now()
        const entry = rateMap.get(ip)
        if (!entry || entry.expiresAt <= now) {
            rateMap.set(ip, { count: 1, expiresAt: now + RATE_WINDOW_MS })
            return { allowed: true, remaining: MAX_SCANS_PER_WINDOW - 1, resetAt: now + RATE_WINDOW_MS }
        }
        entry.count += 1
        return {
            allowed: entry.count <= MAX_SCANS_PER_WINDOW,
            remaining: Math.max(0, MAX_SCANS_PER_WINDOW - entry.count),
            resetAt: entry.expiresAt
        }
    }

    router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

    /**
     * POST /api/screener/scan
     * Performs live technical audit on the submitted URL
     */
    router.post('/screener/scan', async (c) => {
        const body = await c.req.json().catch(() => null)
        const parsed = scanSchema.safeParse(body)
        if (!parsed.success) {
            return c.json({ error: 'invalid_request', message: 'Please provide a valid website URL.' }, 400)
        }

        const ip = getClientAddress(c)
        const rate = checkRateLimit(ip)
        c.header('X-RateLimit-Limit', String(MAX_SCANS_PER_WINDOW))
        c.header('X-RateLimit-Remaining', String(rate.remaining))
        c.header('X-RateLimit-Reset', String(rate.resetAt))

        if (!rate.allowed) {
            apiLogger.warn('Screener scan rate limited', { ip })
            return c.json({
                error: 'rate_limited',
                message: 'Scan rate limit reached. Please wait a few minutes before scanning again.'
            }, 429)
        }

        try {
            const audit = await runAudit(parsed.data.url)

            cacheAudit(audit)
            await storeCompletedScan(audit)

            apiLogger.info('Screener scan completed', {
                scanId: audit.scanId,
                domain: audit.domain,
                overallScore: audit.scores.overall,
                durationMs: audit.durationMs
            })

            return c.json({ ok: true, audit }, 200)
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'unknown_error'
            apiLogger.warn('Screener scan failed', { url: parsed.data.url, error: message })

            if (message === 'blocked_host') {
                return c.json({ error: 'blocked_host', message: 'Internal or private IP addresses cannot be scanned.' }, 400)
            }
            if (message === 'dns_unreachable') {
                return c.json({ error: 'dns_unreachable', message: 'Domain does not exist or DNS lookup failed.' }, 400)
            }
            if (message === 'timeout') {
                return c.json({ error: 'timeout', message: 'The website took too long to respond (>5s).' }, 408)
            }
            if (message === 'not_html') {
                return c.json({ error: 'not_html', message: 'The URL did not return an HTML webpage.' }, 400)
            }
            if (message.startsWith('http_')) {
                const code = message.replace('http_', '')
                return c.json({ error: 'http_error', message: `Website returned an HTTP ${code} error status.` }, 400)
            }

            return c.json({ error: 'scan_failed', message: 'Unable to complete scan. Please verify the URL and try again.' }, 500)
        }
    })

    /**
     * GET /api/screener/report/:id
     * Retrieves a previously completed scan by scan ID, falling back to site_scans on cache miss
     */
    router.get('/screener/report/:id', async (c) => {
        const id = c.req.param('id').trim()
        if (!id) {
            return c.json({ error: 'not_found', message: 'Scan report not found or expired.' }, 404)
        }

        const cached = scanCache.get(id)
        if (cached) {
            return c.json({ ok: true, audit: cached }, 200)
        }

        const stored = await loadStoredAudit({ scanId: id }, { scanId: id })
        if (stored && stored.scanId === id) {
            cacheAudit(stored)
            return c.json({ ok: true, audit: stored }, 200)
        }

        return c.json({ error: 'not_found', message: 'Scan report not found or expired.' }, 404)
    })

    /**
     * GET /api/screener/domain/:domain
     * Retrieves the latest scan for a domain, falling back to site_scans on cache miss
     */
    router.get('/screener/domain/:domain', async (c) => {
        const domain = c.req.param('domain').toLowerCase().trim().replace(/\.+$/, '')
        if (!domain) {
            return c.json({ error: 'not_found', message: 'No recent scan found for this domain.' }, 404)
        }

        const scanId = domainLatestScan.get(domain)
        if (scanId) {
            const cached = scanCache.get(scanId)
            if (cached) {
                return c.json({ ok: true, audit: cached }, 200)
            }
        }

        const stored = await loadStoredAudit({ host: domain }, { domain })
        if (stored) {
            cacheAudit(stored)
            domainLatestScan.set(domain, stored.scanId)
            return c.json({ ok: true, audit: stored }, 200)
        }

        return c.json({ error: 'not_found', message: 'No recent scan found for this domain.' }, 404)
    })

    return router
}

export default createScreenerRouter()
