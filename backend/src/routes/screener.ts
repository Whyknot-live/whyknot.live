import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import { getClientAddress } from '../utils/request'
import { apiLogger } from '../utils/logger'
import {
    runScreenerAudit,
    type RunScreenerOptions,
    type ScreenerAuditResult,
    type ScreenerStage,
} from '../utils/screener'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { SITE_SCANS_COLLECTION, persistSiteScan, type SiteScansCollection } from '../utils/sites'
import {
    SCREENER_REPORTS_COLLECTION,
    findLatestScreenerReportByDomain,
    findScreenerReportById,
    normalizeReportDomain,
    persistScreenerReport,
    type ScreenerReportsCollection,
} from '../utils/screener-reports'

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

export interface ScreenerRouteDeps {
    runAudit?: (url: string, options?: RunScreenerOptions) => Promise<ScreenerAuditResult>
    getCollections?: () => Promise<{
        siteScans: SiteScansCollection
        screenerReports: ScreenerReportsCollection
    }>
    storeTimeoutMs?: number
}

async function defaultGetCollections(): Promise<{
    siteScans: SiteScansCollection
    screenerReports: ScreenerReportsCollection
}> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    const db = getDb()
    return {
        siteScans: db.collection(SITE_SCANS_COLLECTION),
        screenerReports: db.collection(SCREENER_REPORTS_COLLECTION) as unknown as ScreenerReportsCollection,
    }
}

const scanSchema = z.object({
    url: z.string().trim().min(1).max(2048)
})

// Rate limiting (10 scans per 5 minutes per IP)
type RateEntry = { count: number; expiresAt: number }
const RATE_WINDOW_MS = 5 * 60 * 1000
const MAX_SCANS_PER_WINDOW = 10

function mapScanError(err: unknown): { status: 400 | 408 | 500; error: string; message: string } {
    const message = err instanceof Error ? err.message : 'unknown_error'
    if (message === 'blocked_host') {
        return { status: 400, error: 'blocked_host', message: 'Internal or private IP addresses cannot be scanned.' }
    }
    if (message === 'dns_unreachable') {
        return { status: 400, error: 'dns_unreachable', message: 'Domain does not exist or DNS lookup failed.' }
    }
    if (message === 'timeout') {
        return { status: 408, error: 'timeout', message: 'The website took too long to respond (>5s).' }
    }
    if (message === 'not_html') {
        return { status: 400, error: 'not_html', message: 'The URL did not return an HTML webpage.' }
    }
    if (message.startsWith('http_')) {
        const code = message.replace('http_', '')
        return { status: 400, error: 'http_error', message: `Website returned an HTTP ${code} error status.` }
    }
    return { status: 500, error: 'scan_failed', message: 'Unable to complete scan. Please verify the URL and try again.' }
}

export function createScreenerRouter(deps: ScreenerRouteDeps = {}) {
    const router = new Hono()
    const runAudit = deps.runAudit ?? runScreenerAudit
    const getCollections = deps.getCollections ?? defaultGetCollections
    const storeTimeoutMs = deps.storeTimeoutMs ?? STORE_TIMEOUT_MS

    // In-memory cache for recent scans (keyed by scanId and by domain)
    const scanCache = new Map<string, ScreenerAuditResult>()
    const domainLatestScan = new Map<string, string>() // domain -> scanId
    const rateMap = new Map<string, RateEntry>()

    function cacheAudit(audit: ScreenerAuditResult): void {
        scanCache.set(audit.scanId, audit)
        domainLatestScan.set(normalizeReportDomain(audit.domain), audit.scanId)

        // Prune cache if over 500 items
        if (scanCache.size > MAX_CACHE_ENTRIES) {
            const firstKey = scanCache.keys().next().value
            if (firstKey) scanCache.delete(firstKey)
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

    /**
     * A completed scan writes two documents:
     * 1. A lightweight summary upsert into `site_scans` (for GET /api/sites & static builds).
     * 2. The full audit snapshot into `screener_reports` (90-day TTL for shared report links).
     *
     * Failure is logged and swallowed on purpose: the visitor's audit is already real, and a
     * database outage is not a reason to answer a scan with an error.
     */
    async function storeCompletedScan(audit: ScreenerAuditResult): Promise<void> {
        try {
            const now = new Date()
            const stored = await withTimeout(
                (async () => {
                    const { siteScans, screenerReports } = await getCollections()
                    const [siteOk, reportOk] = await Promise.all([
                        persistSiteScan(siteScans, audit, now),
                        persistScreenerReport(screenerReports, audit, now),
                    ])
                    return { siteOk, reportOk }
                })(),
                storeTimeoutMs
            )
            if (!stored) {
                apiLogger.warn('Screener scan persistence timed out', { scanId: audit.scanId })
                return
            }
            if (!stored.siteOk) {
                apiLogger.warn('Screener site_scans summary not stored', { scanId: audit.scanId })
            }
            if (!stored.reportOk) {
                apiLogger.warn('Screener screener_reports snapshot not stored', { scanId: audit.scanId })
            }
        } catch (err: unknown) {
            apiLogger.warn('Screener scan not stored', {
                scanId: audit.scanId,
                error: err instanceof Error ? err.message : 'unknown_error',
            })
        }
    }

    async function loadReportFromDb(scanId: string): Promise<ScreenerAuditResult | null> {
        try {
            return await withTimeout(
                (async () => {
                    const { screenerReports } = await getCollections()
                    return findScreenerReportById(screenerReports, scanId)
                })(),
                storeTimeoutMs
            )
        } catch (err: unknown) {
            apiLogger.warn('Screener report lookup failed', {
                scanId,
                error: err instanceof Error ? err.message : 'unknown_error',
            })
            return null
        }
    }

    async function loadLatestDomainReportFromDb(domain: string): Promise<ScreenerAuditResult | null> {
        try {
            return await withTimeout(
                (async () => {
                    const { screenerReports } = await getCollections()
                    return findLatestScreenerReportByDomain(screenerReports, domain)
                })(),
                storeTimeoutMs
            )
        } catch (err: unknown) {
            apiLogger.warn('Screener domain report lookup failed', {
                domain,
                error: err instanceof Error ? err.message : 'unknown_error',
            })
            return null
        }
    }

    router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

    /**
     * POST /api/screener/scan
     * Performs live technical audit on the submitted URL.
     * Supports NDJSON stage streaming when requested via `Accept: application/x-ndjson` or `?stream=1`,
     * while keeping plain JSON responses backward compatible.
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

        const accept = c.req.header('accept') ?? ''
        const wantsStream = accept.includes('application/x-ndjson') || c.req.query('stream') === '1'

        if (wantsStream) {
            const encoder = new TextEncoder()
            const stream = new ReadableStream<Uint8Array>({
                async start(controller) {
                    let currentStage: ScreenerStage = 'fetch'
                    const emit = (payload: Record<string, unknown>) => {
                        controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`))
                    }
                    try {
                        const audit = await runAudit(parsed.data.url, {
                            onStage: (event) => {
                                currentStage = event.stage
                                emit({ type: 'stage', stage: event.stage, message: event.message })
                            },
                        })
                        cacheAudit(audit)
                        await storeCompletedScan(audit)

                        apiLogger.info('Screener scan completed', {
                            scanId: audit.scanId,
                            domain: audit.domain,
                            overallScore: audit.scores.overall,
                            durationMs: audit.durationMs,
                            streamed: true,
                        })

                        emit({ type: 'complete', ok: true, audit })
                    } catch (err: unknown) {
                        const mapped = mapScanError(err)
                        apiLogger.warn('Screener scan failed', {
                            url: parsed.data.url,
                            stage: currentStage,
                            error: mapped.error,
                        })
                        emit({
                            type: 'error',
                            error: mapped.error,
                            message: mapped.message,
                            stage: currentStage,
                        })
                    } finally {
                        controller.close()
                    }
                },
            })

            return new Response(stream, {
                status: 200,
                headers: {
                    'Content-Type': 'application/x-ndjson; charset=utf-8',
                    'Cache-Control': 'no-cache',
                    'X-RateLimit-Limit': String(MAX_SCANS_PER_WINDOW),
                    'X-RateLimit-Remaining': String(rate.remaining),
                    'X-RateLimit-Reset': String(rate.resetAt),
                },
            })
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
            const mapped = mapScanError(err)
            apiLogger.warn('Screener scan failed', { url: parsed.data.url, error: mapped.error })
            return c.json({ error: mapped.error, message: mapped.message }, mapped.status)
        }
    })

    /**
     * GET /api/screener/report/:id
     * Retrieves a previously completed scan by scan ID (cache first, MongoDB fallback)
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

        const persisted = await loadReportFromDb(id)
        if (persisted) {
            cacheAudit(persisted)
            return c.json({ ok: true, audit: persisted }, 200)
        }

        return c.json({ error: 'not_found', message: 'Scan report not found or expired.' }, 404)
    })

    /**
     * GET /api/screener/domain/:domain
     * Retrieves the latest scan for a domain (cache first, MongoDB fallback)
     */
    router.get('/screener/domain/:domain', async (c) => {
        const domain = normalizeReportDomain(c.req.param('domain'))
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

        const persisted = await loadLatestDomainReportFromDb(domain)
        if (persisted) {
            cacheAudit(persisted)
            return c.json({ ok: true, audit: persisted }, 200)
        }

        return c.json({ error: 'not_found', message: 'No recent scan found for this domain.' }, 404)
    })

    return {
        router,
        /** Test helper to simulate restart/eviction of in-memory maps. */
        clearCache() {
            scanCache.clear()
            domainLatestScan.clear()
        },
        getCacheSize() {
            return scanCache.size
        },
    }
}

const defaultInstance = createScreenerRouter()

export default defaultInstance.router
