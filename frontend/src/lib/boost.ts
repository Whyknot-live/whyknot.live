/**
 * One boost, from the browser.
 *
 * The count this returns is the **server's** count, never the local number plus one: the route
 * reads the board back after the write (`backend/src/routes/votes.ts:203-208`), so a refresh and
 * the number on screen agree. A double tap answers 200 with `created:false` and the same count -
 * a refusal to double count, not an error to show.
 *
 * The token travels in the `Authorization` header and nowhere else: never a query string, never a
 * cookie, never a body field, so it cannot leak through a referrer or a log line.
 */

export type BoostResult =
    | { kind: 'ok'; votes: number; created: boolean }
    | { kind: 'unauthorized' }
    | { kind: 'not_found' }
    | { kind: 'unavailable' }
    | { kind: 'unconfigured' }
    | { kind: 'failed'; status: number };

export interface BoostInput {
    apiBase: string;
    slug: string;
    token: string;
    fetchImpl?: typeof fetch;
}

export function boostUrl(apiBase: string, slug: string): string {
    const base = apiBase.trim().replace(/\/+$/, '');
    return `${base}/api/launches/${encodeURIComponent(slug)}/vote`;
}

/** A count the board can print: a non-negative integer. Anything else is a broken answer. */
function servedCount(value: unknown): number | null {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

export async function boostLaunch(input: BoostInput): Promise<BoostResult> {
    const base = input.apiBase.trim();
    if (!base) return { kind: 'unconfigured' };
    if (!input.token) return { kind: 'unauthorized' };

    const doFetch = input.fetchImpl ?? fetch;

    let response: Response;
    try {
        response = await doFetch(boostUrl(base, input.slug), {
            method: 'POST',
            headers: { Authorization: `Bearer ${input.token}` },
        });
    } catch {
        return { kind: 'failed', status: 0 };
    }

    if (response.status === 401) return { kind: 'unauthorized' };
    if (response.status === 404) return { kind: 'not_found' };
    if (response.status === 503) return { kind: 'unavailable' };
    if (!response.ok) return { kind: 'failed', status: response.status };

    let body: { votes?: unknown; created?: unknown };
    try {
        body = (await response.json()) as { votes?: unknown; created?: unknown };
    } catch {
        return { kind: 'failed', status: response.status };
    }

    const votes = servedCount(body?.votes);
    if (votes === null) return { kind: 'failed', status: response.status };
    return { kind: 'ok', votes, created: body?.created === true };
}
