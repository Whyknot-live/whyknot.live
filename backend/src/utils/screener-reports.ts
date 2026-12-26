/**
 * Stored screener reports: one full audit per scanId, kept on our server for three years.
 *
 * A completed scan used to live only in the route's in-memory Map
 * (backend/src/routes/screener.ts), capped at 500 entries and lost on restart, so a
 * shared report link stopped resolving whenever the process recycled or the cache
 * evicted it — the page called that "expired". T-080 (11 Dec 2026) made every
 * completed scan persist its whole audit here so `GET /api/screener/report/:id`
 * falls back to this collection on a cache miss. The retention limit now enforces
 * the three-year promise on the privacy page:
 *
 * - one row per scanId (unique index, backend/src/utils/mongo.ts);
 * - a MongoDB TTL index on `scannedAt` removes a report three years after the scan
 *   (`expireAfterSeconds`, created where mongo.ts creates its indexes);
 * - a load answers the audit only when the stored document is whole and belongs to
 *   the asked scanId. A corrupt row reads as no report, never as half a report.
 *
 * Both directions never throw, mirroring persistSiteScan: a store outage must not
 * fail the scan it describes. On the read side a store failure still answers
 * (as `unavailable`, never a throw) so the route can say "temporarily
 * unavailable" instead of misreporting an existing link as unknown (M1).
 */

import type { ScreenerAuditResult } from './screener'

export const SCREENER_REPORTS_COLLECTION = 'screener_reports'

/** Three years in seconds: the privacy page's retention limit for screener reports. */
export const SCREENER_REPORT_TTL_SECONDS = 3 * 365 * 24 * 60 * 60

/** Mongo removes a report when its scan time is older than this index's TTL. */
export const SCREENER_REPORT_TTL_INDEX: Record<string, 1 | -1> = { scannedAt: 1 }

/** The slice of the driver needed to ask for the TTL index. */
export interface ScreenerReportsIndexCollection {
    createIndex?(
        keys: Record<string, 1 | -1>,
        options?: Record<string, unknown>
    ): Promise<unknown>
}

/**
 * Ask the store for the three-year TTL index on scannedAt. A test fake without
 * createIndex reports ready; a refused index reports false, never a throw.
 */
export async function ensureScreenerReportTtl(collection: ScreenerReportsIndexCollection): Promise<boolean> {
    if (typeof collection.createIndex !== 'function') return true
    try {
        await collection.createIndex(SCREENER_REPORT_TTL_INDEX, {
            expireAfterSeconds: SCREENER_REPORT_TTL_SECONDS,
            background: true,
            name: 'screener_reports_scannedAt_ttl',
        })
        return true
    } catch {
        return false
    }
}

export interface ScreenerReportDocument {
    scanId: string
    domain: string
    url: string
    audit: ScreenerAuditResult
    scannedAt: Date
}

/** One completed audit to one stored report. Pure: callers pass the clock. */
export function buildReportDocument(audit: ScreenerAuditResult, now: Date): ScreenerReportDocument {
    return {
        scanId: audit.scanId,
        domain: audit.domain,
        url: audit.url,
        audit,
        scannedAt: now,
    }
}

/** The slice of the driver this module needs; a fake in a test can be two fields wide. */
export interface ScreenerReportsCollection {
    updateOne(
        filter: { scanId: string },
        update: { $set: Record<string, unknown> },
        options: { upsert: true }
    ): Promise<unknown>
    findOne(filter: { scanId: string }): Promise<ScreenerReportDocument | Record<string, unknown> | null>
}

/** Store one completed scan's report. Never throws. */
export async function persistScreenerReport(
    collection: ScreenerReportsCollection,
    audit: ScreenerAuditResult,
    now: Date
): Promise<boolean> {
    try {
        const doc = buildReportDocument(audit, now)
        const set: Record<string, unknown> = {
            scanId: doc.scanId,
            domain: doc.domain,
            url: doc.url,
            audit: doc.audit,
            scannedAt: doc.scannedAt,
        }
        await collection.updateOne({ scanId: doc.scanId }, { $set: set }, { upsert: true })
        return true
    } catch {
        return false
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

/**
 * The shape the report page renders from. A stored audit missing any of this is
 * not a report the page can draw, so it reads as no report rather than crashing
 * the render or showing invented blanks.
 */
function isFiniteScore(value: unknown): boolean {
    return typeof value === 'number' && Number.isFinite(value)
}

export function isUsableAudit(value: unknown, scanId: string): value is ScreenerAuditResult {
    if (!isRecord(value)) return false
    if (value.scanId !== scanId) return false
    if (typeof value.domain !== 'string' || typeof value.url !== 'string') return false
    if (typeof value.timestamp !== 'string') return false
    // Every score the page and card draw must be a finite number (m3): overall
    // plus all four pillars, matching the ScreenerAuditResult scores shape.
    if (
        !isRecord(value.scores) ||
        !isFiniteScore(value.scores.overall) ||
        !isFiniteScore(value.scores.performance) ||
        !isFiniteScore(value.scores.accessibility) ||
        !isFiniteScore(value.scores.bestPractices) ||
        !isFiniteScore(value.scores.seo)
    ) {
        return false
    }
    if (!isRecord(value.metrics)) return false
    if (!isRecord(value.security) || !Array.isArray(value.security.headers)) return false
    if (!Array.isArray(value.findings) || !Array.isArray(value.techStack)) return false
    return true
}

/**
 * The three answers a report load can give, kept distinct (M1): a store outage
 * must not read as "no such report", or a transient Mongo failure would turn
 * existing links into 404s. A corrupt row is a `miss` — no report, never half
 * a report — while a thrown store failure is `unavailable`.
 */
export type ScreenerReportLoad =
    | { kind: 'hit'; audit: ScreenerAuditResult }
    | { kind: 'miss' }
    | { kind: 'unavailable' }

/**
 * Load one report by scanId, at any age. Never throws: a missing row or an
 * unusable document answers `miss`, a store failure answers `unavailable`.
 */
export async function loadScreenerReport(
    collection: ScreenerReportsCollection,
    scanId: string
): Promise<ScreenerReportLoad> {
    try {
        const doc = await collection.findOne({ scanId })
        if (!doc || typeof doc !== 'object') return { kind: 'miss' }
        const audit = (doc as Record<string, unknown>).audit
        return isUsableAudit(audit, scanId) ? { kind: 'hit', audit } : { kind: 'miss' }
    } catch {
        return { kind: 'unavailable' }
    }
}
