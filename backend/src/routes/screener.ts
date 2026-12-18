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
import { SITE_SCANS_COLLECTION, buildSiteScanDocument, isRootUrl, persistSiteScan, type SiteScansCollection } from '../utils/sites'
import { queueScoreChangedAlerts, type WatchAlertsDb } from '../jobs/send-watch-alerts'
import {
    SCREENER_REPORTS_COLLECTION,
    loadLatestScreenerReportByDomain,
    loadScreenerReport,
    normalizeReportDomain,
    persistScreenerReport,
    type ScreenerReportsCollection,
} from '../utils/screener-reports'

/** A scan is a 5-second answer; a store that hangs must not hold it longer than this. */
const STORE_TIMEOUT_MS = 5000

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms)
    })
    return Promise.race([work, timeout]).finally(() => {
        if (timer) clearTimeout(timer)
    })
}

/** The slice of the driver the store calls need, resolved per use (production connects lazily, a test hands over fakes). */
export interface ScreenerCollections {
    siteScans: SiteScansCollection
    reports: ScreenerReportsCollection
}

export interface ScreenerDeps {
    runAudit: (url: string, options?: RunScreenerOptions) => Promise<ScreenerAuditResult>
    collections: () => Promise<ScreenerCollections>
    /** Clock for the rate-limit windows; production uses Date.now, a test hands over a fake. */
    now?: () => number
    /** In-memory scan cache cap; production 500, a test can shrink it to force eviction. */
    cacheLimit?: number
}

const defaultDeps: ScreenerDeps = {
    runAudit: runScreenerAudit,
    collections: async () => {
        const env = validateEnv()
        await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
        const db = getDb()
        return {
            siteScans: db.collection(SITE_SCANS_COLLECTION),
            reports: db.collection(SCREENER_REPORTS_COLLECTION),
        }
    },
}

/**
 * A completed scan becomes one stored listing (backend/src/utils/sites.ts) for root homepage
 * URLs and one persisted report (backend/src/utils/screener-reports.ts) per scanId.
 *
 * Only root homepage URLs are persisted to `site_scans` so sub-path scans cannot overwrite a
 * host's canonical listing. Failure is logged and swallowed on purpose: the visitor's audit is
 * already real, and a database outage is not a reason to answer a scan with an error. The
 * returned flag says whether the report itself persisted (M1): when it is false the scan still
 * answers 200, but the client is told the report link is not saved, so the report page can say
 * so instead of promising a link that does not expire.
 */
async function storeCompletedScan(deps: ScreenerDeps, audit: ScreenerAuditResult): Promise<boolean> {
    try {
        const { siteScans, reports } = await deps.collections()
        let siteScanStored: boolean | null = true
        if (isRootUrl(audit.url)) {
            // Score-change slice (gap 4): read the stored score before the upsert overwrites
            // it, so a rescan that actually moved the score can claim watch alerts. A fake
            // collection without findOne simply yields no previous score (no claim).
            const doc = buildSiteScanDocument(audit, new Date())
            let previousScore: number | undefined
            try {
                const finder = siteScans as unknown as { findOne?: (f: Record<string, unknown>) => Promise<Record<string, unknown> | null> }
                const prev = await finder.findOne?.({ host: doc.host })
                if (prev && typeof prev.score === 'number' && Number.isFinite(prev.score)) previousScore = prev.score
            } catch {
                previousScore = undefined
            }
            siteScanStored = await withTimeout(
                persistSiteScan(siteScans, audit, new Date()),
                STORE_TIMEOUT_MS
            )
            if (siteScanStored && previousScore !== undefined && previousScore !== doc.score) {
                // Fire-and-forget like the reviews fan-out (F3): the scan answer never waits
                // on mail, and a claim failure is logged, never surfaced to the scanner.
                void queueScoreChangedAlerts(getDb() as unknown as WatchAlertsDb, {
                    slug: doc.slug,
                    scanId: audit.scanId,
                    previousScore,
                    score: doc.score,
                    scannedAt: new Date(),
                }).catch((err) => {
                    apiLogger.warn('score alert claim failed; scan unaffected', {
                        slug: doc.slug,
                        error: err instanceof Error ? err.message : 'unknown_error',
                    })
                })
            }
        }
        // The report link must outlive this process (T-080): persist the whole
        // audit per scanId, with no expiry, beside the one-per-host site summary.
        const reportStored = await withTimeout(
            persistScreenerReport(reports, audit, new Date()),
            STORE_TIMEOUT_MS
        )
        if (!siteScanStored || !reportStored) {
            apiLogger.warn('Screener scan not stored', { scanId: audit.scanId })
        }
        return reportStored === true
    } catch (err: unknown) {
        apiLogger.warn('Screener scan not stored', {
            scanId: audit.scanId,
            error: err instanceof Error ? err.message : 'unknown_error',
        })
        return false
    }
}

const scanSchema = z.object({
    url: z.string().trim().min(1).max(2048)
})

// Rate limiting: scans 10 per 5 minutes per IP (unchanged house limit). Report
// misses get their own budget (M2): a cache miss followed by a store miss is
// the enumeration shape, so it is counted, while hits are never limited.
type RateEntry = { count: number; expiresAt: number }
export const RATE_WINDOW_MS = 5 * 60 * 1000
export const MAX_SCANS_PER_WINDOW = 10
/** 30 unknown links / 5 min / IP: headroom for mistyped or retried shared links behind one NAT address, while bounding store probing to ~8.6k misses/day/IP. */
export const MAX_REPORT_MISSES_PER_WINDOW = 30
export const REPORT_MISS_WINDOW_MS = RATE_WINDOW_MS
/** In-memory scan cache cap (production; the persisted store is the source of truth past it). */
export const SCAN_CACHE_LIMIT = 500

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

function recordRateHit(
    map: Map<string, RateEntry>,
    ip: string,
    max: number,
    windowMs: number,
    now: number
): { allowed: boolean; remaining: number; resetAt: number } {
    const entry = map.get(ip)
    if (!entry || entry.expiresAt <= now) {
        map.set(ip, { count: 1, expiresAt: now + windowMs })
        return { allowed: true, remaining: max - 1, resetAt: now + windowMs }
    }
    entry.count += 1
    return {
        allowed: entry.count <= max,
        remaining: Math.max(0, max - entry.count),
        resetAt: entry.expiresAt
    }
}

/** Reads the budget without spending it: a hit must never be charged as a miss. */
function peekRateLimit(
    map: Map<string, RateEntry>,
    ip: string,
    max: number,
    windowMs: number,
    now: number
): { allowed: boolean; remaining: number; resetAt: number } {
    const entry = map.get(ip)
    if (!entry || entry.expiresAt <= now) {
        return { allowed: true, remaining: max, resetAt: now + windowMs }
    }
    return {
        allowed: entry.count < max,
        remaining: Math.max(0, max - entry.count),
        resetAt: entry.expiresAt
    }
}

export function createScreenerRouter(deps: ScreenerDeps = defaultDeps) {
    const router = new Hono()
    const cacheLimit = deps.cacheLimit ?? SCAN_CACHE_LIMIT
    const nowMs = () => (deps.now ?? Date.now)()

    // In-memory cache for recent scans (keyed by scanId and by domain)
    const scanCache = new Map<string, ScreenerAuditResult>()
    const domainLatestScan = new Map<string, string>() // domain -> scanId
    // ScanIds whose report reached the store in this process, so a cache hit can
    // still answer the persisted flag honestly. Pruned together with the cache.
    const persistedScanIds = new Set<string>()
    const scanRateMap = new Map<string, RateEntry>()
    const reportMissRateMap = new Map<string, RateEntry>()

    // One prune for every insert (POST and the GET fallback, m6): while over the
    // cap, drop the oldest entry. Before, only the POST path pruned (and only
    // one entry), so fallback reads could grow the cache past its cap.
    function pruneScanCache() {
        while (scanCache.size > cacheLimit) {
            const firstKey = scanCache.keys().next().value
            if (!firstKey) break
            scanCache.delete(firstKey)
            persistedScanIds.delete(firstKey)
        }
    }

    function rememberScan(audit: ScreenerAuditResult, latestForDomain: boolean) {
        scanCache.set(audit.scanId, audit)
        if (latestForDomain) domainLatestScan.set(normalizeReportDomain(audit.domain), audit.scanId)
        pruneScanCache()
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
        const rate = recordRateHit(scanRateMap, ip, MAX_SCANS_PER_WINDOW, RATE_WINDOW_MS, nowMs())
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
                        const audit = await deps.runAudit(parsed.data.url, {
                            onStage: (event) => {
                                currentStage = event.stage
                                emit({ type: 'stage', stage: event.stage, message: event.message })
                            },
                        })

                        rememberScan(audit, true)

                        const persisted = await storeCompletedScan(deps, audit)
                        if (persisted) persistedScanIds.add(audit.scanId)

                        apiLogger.info('Screener scan completed', {
                            scanId: audit.scanId,
                            domain: audit.domain,
                            overallScore: audit.scores.overall,
                            durationMs: audit.durationMs,
                            streamed: true,
                        })

                        emit({ type: 'complete', ok: true, audit, persisted })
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
            const audit = await deps.runAudit(parsed.data.url)

            rememberScan(audit, true)

            const persisted = await storeCompletedScan(deps, audit)
            if (persisted) persistedScanIds.add(audit.scanId)

            apiLogger.info('Screener scan completed', {
                scanId: audit.scanId,
                domain: audit.domain,
                overallScore: audit.scores.overall,
                durationMs: audit.durationMs
            })

            return c.json({ ok: true, audit, persisted }, 200)
        } catch (err: unknown) {
            const mapped = mapScanError(err)
            apiLogger.warn('Screener scan failed', { url: parsed.data.url, error: mapped.error })
            return c.json({ error: mapped.error, message: mapped.message }, mapped.status)
        }
    })

    /**
     * GET /api/screener/report/:id
     * Retrieves a previously completed scan by scan ID
     */
    router.get('/screener/report/:id', async (c) => {
        const id = c.req.param('id')
        const cached = scanCache.get(id)
        if (cached) {
            return c.json({ ok: true, audit: cached, persisted: persistedScanIds.has(id) }, 200)
        }
        // Cache miss is not expiry (T-080): the scan persisted its whole audit at scan
        // time, so an old link resolves from the store at any age. A store hit re-seeds
        // the cache; a store outage answers unavailable (503), distinct from the
        // unknown-id 404 (M1). Confirmed misses spend the miss budget (M2, peeked
        // before the store so an exhausted budget never reaches it); hits are free.
        const ip = getClientAddress(c)
        const missPeek = peekRateLimit(reportMissRateMap, ip, MAX_REPORT_MISSES_PER_WINDOW, REPORT_MISS_WINDOW_MS, nowMs())
        if (!missPeek.allowed) {
            c.header('X-RateLimit-Limit', String(MAX_REPORT_MISSES_PER_WINDOW))
            c.header('X-RateLimit-Remaining', '0')
            c.header('X-RateLimit-Reset', String(missPeek.resetAt))
            apiLogger.warn('Screener report miss rate limited', { ip })
            return c.json({
                error: 'rate_limited',
                message: 'Too many unknown report links from this address. Please wait a few minutes and try again.'
            }, 429)
        }
        try {
            const { reports } = await deps.collections()
            const loaded = await withTimeout(loadScreenerReport(reports, id), STORE_TIMEOUT_MS)
            if (loaded === null || loaded.kind === 'unavailable') {
                return c.json({ error: 'report_unavailable', message: 'Saved reports are temporarily unavailable. Please try again later.' }, 503)
            }
            if (loaded.kind === 'hit') {
                persistedScanIds.add(id)
                rememberScan(loaded.audit, false)
                return c.json({ ok: true, audit: loaded.audit, persisted: true }, 200)
            }
            recordRateHit(reportMissRateMap, ip, MAX_REPORT_MISSES_PER_WINDOW, REPORT_MISS_WINDOW_MS, nowMs())
        } catch {
            return c.json({ error: 'report_unavailable', message: 'Saved reports are temporarily unavailable. Please try again later.' }, 503)
        }
        return c.json({ error: 'not_found', message: 'Scan report not found.' }, 404)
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
                return c.json({ ok: true, audit: cached, persisted: persistedScanIds.has(scanId) }, 200)
            }
        }

        try {
            const { reports } = await deps.collections()
            const loaded = await withTimeout(loadLatestScreenerReportByDomain(reports, domain), STORE_TIMEOUT_MS)
            if (loaded && loaded.kind === 'hit') {
                persistedScanIds.add(loaded.audit.scanId)
                rememberScan(loaded.audit, true)
                return c.json({ ok: true, audit: loaded.audit, persisted: true }, 200)
            }
        } catch {
            // Fall through to 404 when domain lookup store is unavailable
        }

        return c.json({ error: 'not_found', message: 'No recent scan found for this domain.' }, 404)
    })

    return router
}

export default createScreenerRouter()
