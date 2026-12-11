/**
 * Dedicated `screener_reports` persistence.
 *
 * Full Screener audit payloads are persisted here for 90 days (TTL on `createdAt`),
 * keeping `site_scans` lightweight for static site listing builds while ensuring
 * shared report links survive backend restarts and in-memory cache evictions.
 */

import type { ScreenerAuditResult } from './screener'

export const SCREENER_REPORTS_COLLECTION = 'screener_reports'

/** 90-day retention window for persisted Screener reports (in seconds). */
export const SCREENER_REPORT_TTL_SECONDS = 90 * 24 * 60 * 60

export interface ScreenerReportDocument {
    scanId: string
    domain: string
    url: string
    scannedAt: Date
    createdAt: Date
    audit: ScreenerAuditResult
}

export interface ScreenerReportUpsert {
    filter: { scanId: string }
    update: { $setOnInsert: ScreenerReportDocument }
    options: { upsert: true }
}

/** Minimal driver surface so unit tests can run against an in-memory collection. */
export interface ScreenerReportsCollection {
    updateOne(
        filter: { scanId: string },
        update: { $setOnInsert: ScreenerReportDocument },
        options: { upsert: true }
    ): Promise<unknown>
    findOne(
        filter: Record<string, unknown>,
        options?: { sort?: Record<string, 1 | -1> }
    ): Promise<Record<string, unknown> | null>
}

export function normalizeReportDomain(raw: string): string {
    return raw.trim().toLowerCase().replace(/\.+$/, '')
}

function parseScannedAt(timestamp: string, fallback: Date): Date {
    const parsed = new Date(timestamp)
    return Number.isNaN(parsed.valueOf()) ? fallback : parsed
}

/** Build a `screener_reports` document from a completed audit. Pure. */
export function buildScreenerReportDocument(
    audit: ScreenerAuditResult,
    now: Date
): ScreenerReportDocument {
    return {
        scanId: audit.scanId,
        domain: normalizeReportDomain(audit.domain),
        url: audit.url,
        scannedAt: parseScannedAt(audit.timestamp, now),
        createdAt: now,
        audit,
    }
}

export function screenerReportUpsert(doc: ScreenerReportDocument): ScreenerReportUpsert {
    return {
        filter: { scanId: doc.scanId },
        update: { $setOnInsert: doc },
        options: { upsert: true },
    }
}

/** Extract and validate a stored `ScreenerAuditResult` from a MongoDB row. */
export function extractScreenerAudit(doc: Record<string, unknown> | null | undefined): ScreenerAuditResult | null {
    if (!doc || typeof doc !== 'object') return null
    const candidate = doc.audit
    if (!candidate || typeof candidate !== 'object') return null
    const audit = candidate as Partial<ScreenerAuditResult>
    if (
        typeof audit.scanId !== 'string' ||
        typeof audit.url !== 'string' ||
        typeof audit.domain !== 'string' ||
        typeof audit.timestamp !== 'string' ||
        !audit.scores ||
        typeof audit.scores.overall !== 'number'
    ) {
        return null
    }
    return audit as ScreenerAuditResult
}

/** Persist a completed audit snapshot. Never throws so live scans are never blocked by DB outages. */
export async function persistScreenerReport(
    collection: ScreenerReportsCollection,
    audit: ScreenerAuditResult,
    now: Date
): Promise<boolean> {
    try {
        const op = screenerReportUpsert(buildScreenerReportDocument(audit, now))
        await collection.updateOne(op.filter, op.update, op.options)
        return true
    } catch {
        return false
    }
}

/** Look up a persisted report by scanId. Returns null on miss or error. */
export async function findScreenerReportById(
    collection: ScreenerReportsCollection,
    scanId: string
): Promise<ScreenerAuditResult | null> {
    const trimmed = scanId.trim()
    if (!trimmed) return null
    try {
        const row = await collection.findOne({ scanId: trimmed })
        return extractScreenerAudit(row)
    } catch {
        return null
    }
}

/** Look up the latest persisted report for a domain. Returns null on miss or error. */
export async function findLatestScreenerReportByDomain(
    collection: ScreenerReportsCollection,
    domain: string
): Promise<ScreenerAuditResult | null> {
    const normalized = normalizeReportDomain(domain)
    if (!normalized) return null
    try {
        const row = await collection.findOne({ domain: normalized }, { sort: { scannedAt: -1 } })
        return extractScreenerAudit(row)
    } catch {
        return null
    }
}
