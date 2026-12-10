/**
 * Client-side error classification and progress scheduling helpers for
 * WhyKnot Screener (/screener/scan and /screener/report/[id]).
 */

export type ScanStepId = 'fetch' | 'tech' | 'audit' | 'report';

export interface ScanStepScheduleItem {
    id: ScanStepId;
    delayMs: number;
    logMessage: string;
}

export const SCAN_STEP_SCHEDULE: readonly ScanStepScheduleItem[] = [
    {
        id: 'fetch',
        delayMs: 0,
        logMessage: 'Fetching the page and measuring response time.',
    },
    {
        id: 'tech',
        delayMs: 900,
        logMessage: 'Reading script assets and meta tags for framework signals.',
    },
    {
        id: 'audit',
        delayMs: 2000,
        logMessage: 'Evaluating accessibility, security headers, and SEO metadata.',
    },
    {
        id: 'report',
        delayMs: 3400,
        logMessage: 'Calculating the composite score and remediation findings.',
    },
] as const;

export interface ScanFailureClassification {
    retryable: boolean;
    code: string;
    message: string;
}

const INPUT_ERROR_CODES = new Set([
    'invalid_request',
    'blocked_host',
    'dns_unreachable',
    'not_html',
    'http_error',
]);

function normalizeCode(raw: string | null | undefined, fallback: string): string {
    const cleaned = (raw ?? '').trim().replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    return (cleaned || fallback).toUpperCase();
}

/**
 * Classifies Screener scan failures into retryable transient failures vs.
 * non-retryable input errors matching backend/src/routes/screener.ts.
 */
export function classifyScanFailure(
    status: number | null,
    errorCode?: string | null,
    message?: string | null,
): ScanFailureClassification {
    const trimmedMessage = (message ?? '').trim();
    const normalizedError = (errorCode ?? '').trim().toLowerCase();

    // Network failure or unavailable API base
    if (status === null) {
        if (normalizedError === 'service_unavailable') {
            return {
                retryable: true,
                code: 'SERVICE_UNAVAILABLE',
                message: trimmedMessage || 'The Screener is temporarily unavailable. Try again in a moment.',
            };
        }
        return {
            retryable: true,
            code: normalizeCode(errorCode, 'NETWORK_UNREACHABLE'),
            message: trimmedMessage || 'The Screener could not reach the server. Check your connection and try again.',
        };
    }

    if (status === 408) {
        return {
            retryable: true,
            code: normalizeCode(errorCode, 'TIMEOUT'),
            message: trimmedMessage || 'The target site took too long to respond. Try running the scan again.',
        };
    }

    if (status === 429) {
        return {
            retryable: true,
            code: normalizeCode(errorCode, 'RATE_LIMITED'),
            message: trimmedMessage || 'Scan rate limit reached. Wait a moment and try again.',
        };
    }

    if (status >= 500) {
        return {
            retryable: true,
            code: normalizeCode(errorCode, 'SERVER_ERROR'),
            message: trimmedMessage || 'The Screener encountered a temporary server error. Try again in a moment.',
        };
    }

    if (status === 400 || INPUT_ERROR_CODES.has(normalizedError) || (status >= 400 && status < 500)) {
        return {
            retryable: false,
            code: normalizeCode(errorCode, 'INVALID_URL'),
            message: trimmedMessage || 'This URL cannot be scanned. Check the address and try another link.',
        };
    }

    // Fallback for unexpected 2xx responses missing an audit payload
    return {
        retryable: true,
        code: normalizeCode(errorCode, 'INVALID_RESPONSE'),
        message: trimmedMessage || 'The Screener returned an incomplete response. Try running the scan again.',
    };
}

export type ReportFailureKind = 'expired' | 'error';

export interface ReportFailureClassification {
    kind: ReportFailureKind;
    message: string;
}

/**
 * Separates expired reports (HTTP 404) from transient errors (network errors,
 * API base errors, HTTP 5xx, or unexpected non-404 responses).
 */
export function classifyReportFailure(
    status: number | null,
    message?: string | null,
): ReportFailureClassification {
    if (status === 404) {
        return {
            kind: 'expired',
            message: 'Reports are kept for a short window after a scan. Run the audit again to see fresh results.',
        };
    }

    const trimmedMessage = (message ?? '').trim();
    if (status === null) {
        return {
            kind: 'error',
            message: trimmedMessage || 'The Screener could not be reached. Check your connection and try again.',
        };
    }

    return {
        kind: 'error',
        message: trimmedMessage || 'A temporary server error prevented loading this report. Try again in a moment.',
    };
}
