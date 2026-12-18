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
 * fail the scan it describes. On the read side a store failure still answers
 * (as `unavailable`, never a throw) so the route can say "temporarily
 * unavailable" instead of misreporting an existing link as unknown (M1).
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

export function normalizeReportDomain(raw: string): string {
    return raw.trim().toLowerCase().replace(/\.+$/, '')
}

/** One completed audit to one stored report. Pure: callers pass the clock. */
export function buildReportDocument(audit: ScreenerAuditResult, now: Date): ScreenerReportDocument {
    return {
        scanId: audit.scanId,
        domain: normalizeReportDomain(audit.domain),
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

/**
 * Load the latest persisted report for a domain, sorted newest first.
 * Never throws: returns `miss` on empty/corrupt rows and `unavailable` on store errors.
 */
export async function loadLatestScreenerReportByDomain(
    collection: ScreenerReportsCollection,
    domain: string
): Promise<ScreenerReportLoad> {
    const normalized = normalizeReportDomain(domain)
    if (!normalized) return { kind: 'miss' }
    try {
        const finder = collection as unknown as {
            findOne: (
                filter: Record<string, unknown>,
                options?: { sort?: Record<string, 1 | -1> }
            ) => Promise<Record<string, unknown> | null>
        }
        const doc = await finder.findOne({ domain: normalized }, { sort: { scannedAt: -1 } })
        if (!doc || typeof doc !== 'object') return { kind: 'miss' }
        const scanId = typeof doc.scanId === 'string' ? doc.scanId : ''
        const audit = doc.audit
        return scanId && isUsableAudit(audit, scanId) ? { kind: 'hit', audit } : { kind: 'miss' }
    } catch {
        return { kind: 'unavailable' }
    }
}
