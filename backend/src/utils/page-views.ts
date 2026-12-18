/**
 * Page-view counters: one aggregate row per (UTC day, path), never one row per visit.
 *
 * The unit Jay's brief names is "our own page counters" - a number we compute and store
 * ourselves, not a third-party script. Two rules make this consent-free rather than tracking:
 *
 *   1. Nothing about the person is stored. No IP, no user agent, no cookie, no session id.
 *      A row is (path, day, count) and nothing else - `views.test.ts` asserts exactly those keys,
 *      so a later "improvement" that quietly adds an identifier fails the build.
 *   2. The page a visit is attributed to is normalised, so two spellings of one page cannot become
 *      two rows, and a caller cannot invent a key. That is the one real risk here: an unvalidated
 *      path lets a stranger write arbitrary keys into our database and grow it without bound.
 *
 * The pure functions live here so the tests need no database, and so the route file stays a
 * transport detail. `routes/views.ts` is the only caller.
 */

export const PAGE_VIEWS_COLLECTION = 'page_views';

/** Long enough for any real page; short enough that a key cannot be a payload. */
export const PAGE_VIEW_MAX_PATH_LENGTH = 200;

/**
 * A path we are willing to count: a leading slash, then only characters that occur in a real
 * route (letters, digits, dot, underscore, tilde, slash, hyphen). Anything else - a scheme,
 * a host, whitespace, a query, an encoded escape - is refused rather than sanitised, because a
 * refused path stores nothing and a sanitised one can still surprise us later.
 */
const PATH_PATTERN = /^\/[A-Za-z0-9._~/-]*$/;

/**
 * Normalise a raw request path to the bucket we count in, or `null` when it must not be counted.
 *
 * - `/launches/` and `/launches` are the same page, so the trailing slash goes.
 * - A query or a fragment is **refused, not cut**. The beacon sends `location.pathname`, which
 *   carries neither, so the only thing accepting one would add is a substring a caller chose -
 *   and that is how `/a?x=</script>` becomes a key. A refused path stores nothing.
 * - Case is folded: `/Launches` and `/launches` are one page on this site.
 * - A protocol-relative `//host` is refused before the interior-slash collapse, or the collapse
 *   would quietly turn it into `/host` and count it.
 */
export function normalizePagePath(raw: unknown): string | null {
    if (typeof raw !== 'string') {
        return null;
    }
    let path = raw.trim();
    if (!path.startsWith('/')) {
        return null;
    }
    if (path.startsWith('//')) {
        return null;
    }
    if (path.includes('?') || path.includes('#')) {
        return null;
    }
    path = path.toLowerCase();
    // `/a//b` and `/a/b` are one page; collapse duplicate interior slashes.
    path = path.replace(/\/{2,}/g, '/');
    if (path.length > 1 && path.endsWith('/')) {
        path = path.replace(/\/+$/, '');
    }
    if (path === '' || path.length > PAGE_VIEW_MAX_PATH_LENGTH) {
        return null;
    }
    if (!PATH_PATTERN.test(path)) {
        return null;
    }
    return path;
}

/** The UTC day a view belongs to: `YYYY-MM-DD`, so a count is bounded and readable. */
export function viewDay(now: Date = new Date()): string {
    return now.toISOString().slice(0, 10);
}

/** The upsert key for one page on one day. Same path + same day is the same row, by design. */
export function buildViewKey(path: string, day: string): { path: string; day: string } {
    return { path, day };
}

export interface PageViewDoc {
    path: string;
    day: string;
    count: number;
}

/**
 * The last-14-days daily series the board stat frame sparkline draws (decider #10 pick A).
 * Pure over grouped rows `{ _id: day, total }` plus the window's day strings (oldest first):
 * every window day appears exactly once, missing days zero-filled so the line is continuous,
 * malformed totals count zero like `sumViewCounts`. Lifetime totals stay the $group sum's job;
 * this only shapes the recent window and cannot double-count it.
 */
export function viewsByDaySeries(rows: Array<{ _id?: unknown; total?: unknown }>, days: string[]): number[] {
    const byDay = new Map<string, number>();
    for (const row of rows) {
        const day = typeof row?._id === 'string' ? row._id : '';
        const total =
            typeof row?.total === 'number' && Number.isFinite(row.total) && row.total > 0 ? Math.floor(row.total) : 0;
        if (day) byDay.set(day, (byDay.get(day) ?? 0) + total);
    }
    return days.map((day) => byDay.get(day) ?? 0);
}

/** The window day strings, oldest first, ending at `now`'s UTC day inclusive. */
export function viewsSeriesDays(now: Date, length: number): string[] {
    const days: string[] = [];
    for (let back = length - 1; back >= 0; back -= 1) {
        days.push(viewDay(new Date(now.valueOf() - back * 86_400_000)));
    }
    return days;
}

/**
 * Sum the day rows the store returned. A missing or malformed `count` counts as zero rather
 * than throwing: a bad row must not blank a number or take a page down.
 */
export function sumViewCounts(rows: Array<{ count?: unknown }>): number {
    let total = 0;
    for (const row of rows) {
        const value = typeof row?.count === 'number' && Number.isFinite(row.count) ? row.count : 0;
        if (value > 0) {
            total += Math.floor(value);
        }
    }
    return total;
}
