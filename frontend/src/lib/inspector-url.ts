export interface UrlFetchOutcome {
    ok: boolean;
    text?: string;
    status?: number;
    timedOut?: boolean;
}

export interface UrlFailureSummary {
    kind: 'http' | 'timeout' | 'cors';
    message: string;
}

/**
 * Classifies a dual URL fetch failure (both the page and /llms.txt failed) into
 * an exact, honest reason: HTTP status error, timeout, or cross-origin block.
 */
export function classifyUrlFailure(
    host: string,
    pageResult: UrlFetchOutcome,
    llmsResult: UrlFetchOutcome,
): UrlFailureSummary {
    if (typeof pageResult.status === 'number') {
        return {
            kind: 'http',
            message: `HTTP ${pageResult.status} from ${host}. The page could not be read from this tab.`,
        };
    }

    if (pageResult.timedOut === true || llmsResult.timedOut === true) {
        return {
            kind: 'timeout',
            message:
                'The site did not answer within 8 seconds, so nothing was checked. That is not a pass.',
        };
    }

    if (typeof llmsResult.status === 'number') {
        return {
            kind: 'http',
            message: `HTTP ${llmsResult.status} from ${host} for /llms.txt. The page could not be read from this tab.`,
        };
    }

    return {
        kind: 'cors',
        message:
            `Your browser was not allowed to read ${host}. It sends no cross-origin permission ` +
            '(no Access-Control-Allow-Origin), so this page cannot see its files.',
    };
}
