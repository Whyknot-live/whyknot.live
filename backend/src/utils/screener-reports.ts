/**
 * Stored screener reports: one full audit per scanId, kept for the life of its link.
 *
 * A completed scan used to live only in the route's in-memory Map
 * (backend/src/routes/screener.ts), capped at 500 entries and lost on restart, so a
 * shared report link stopped resolving whenever the process recycled or the cache
 * evicted it — the page called that "expired". T-080 (11 Dec 2026) makes report
 * links non-expiring: every completed scan also persists its whole audit here, and
 * `GET /api/screener/report/:id` falls back to this collection on a cache miss.
 *
 * The retention rule is deliberate and total:
 *
 * - one row per scanId (unique index, backend/src/utils/mongo.ts);
 * - **no TTL index and no deletion path** — nothing removes a report by age, ever.
 *   Growth is bounded only by the scan rate limit (10 scans / 5 minutes / IP in
 *   routes/screener.ts); each row is one small JSON audit. If retention ever needs
 *   to change, that is a separate, deliberate decision, not an index accident;
 * - a load answers the audit only when the stored document is whole and belongs to
 *   the asked scanId. A corrupt row reads as no report, never as half a report.
 *
 * Both directions never throw, mirroring persistSiteScan: a store outage must not
 * fail the scan it describes, and a missing store must not turn a report read into
 * a 500.
 */

import type { ScreenerAuditResult } from './screener'

export const SCREENER_REPORTS_COLLECTION = 'screener_reports'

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
export function isUsableAudit(value: unknown, scanId: string): value is ScreenerAuditResult {
    if (!isRecord(value)) return false
    if (value.scanId !== scanId) return false
    if (typeof value.domain !== 'string' || typeof value.url !== 'string') return false
    if (typeof value.timestamp !== 'string') return false
    if (!isRecord(value.scores) || typeof value.scores.overall !== 'number') return false
    if (!isRecord(value.metrics)) return false
    if (!isRecord(value.security) || !Array.isArray(value.security.headers)) return false
    if (!Array.isArray(value.findings) || !Array.isArray(value.techStack)) return false
    return true
}

/**
 * Load one report by scanId, at any age. Never throws: any store failure, missing
 * row, or unusable document answers null (the route's 404), never a 500.
 */
export async function loadScreenerReport(
    collection: ScreenerReportsCollection,
    scanId: string
): Promise<ScreenerAuditResult | null> {
    try {
        const doc = await collection.findOne({ scanId })
        if (!doc || typeof doc !== 'object') return null
        const audit = (doc as Record<string, unknown>).audit
        return isUsableAudit(audit, scanId) ? audit : null
    } catch {
        return null
    }
}
