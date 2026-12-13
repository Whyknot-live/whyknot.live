/**
 * Newsletter archive merge.
 *
 * The archive page renders from `frontend/src/content/newsletter.json`, which is a checked-in
 * seed. Issues actually sent from the admin endpoint are written to Mongo and served by
 * `GET /api/newsletter/issues` (backend/src/routes/newsletter.ts). This module turns the API
 * payload into the same shape the page renders, so the rules are testable without Astro and
 * without a network.
 *
 * - an issue is only shown when it is complete: a number, slug, subject, ISO day, exactly five
 *   rising entries, exactly three deals and one usable underdog. Anything less is dropped rather
 *   than rendered as a half issue;
 * - an API issue with the same slug as a seed issue replaces that seed row in place; an API-only
 *   issue is appended, and the newest number sorts first;
 * - a slug that arrives twice in one payload produces one card.
 *
 * Nothing here imports `astro:content` or makes a request: the caller supplies the seed and the
 * rows, so the archive rules run on a machine that cannot build the site.
 */

/** One archive entry, exactly the fields the issue page renders. */
export interface ArchiveEntry {
    name: string;
    tagline: string;
    url: string;
    slug?: string;
    score?: number;
    votes?: number;
    sponsored?: boolean;
    blurb?: string;
}

export interface ArchiveIssue {
    number: number;
    slug: string;
    subject: string;
    date: string;
    intro?: string;
    rising: ArchiveEntry[];
    deals: ArchiveEntry[];
    underdog: ArchiveEntry;
    sponsor?: { name: string; tagline: string; url: string; sponsored: boolean };
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function isoDay(value: unknown): string | null {
    const asText = text(value);
    if (!asText) return null;
    // Slot days are YYYY-MM-DD; anything else is refused rather than guessed into a timezone.
    return /^\d{4}-\d{2}-\d{2}$/.test(asText) ? asText : null;
}

function positiveInt(value: unknown): number | null {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}

function parseEntry(raw: unknown): ArchiveEntry | null {
    if (!raw || typeof raw !== 'object') return null;
    const row = raw as Record<string, unknown>;
    const name = text(row.name);
    const tagline = text(row.tagline);
    const url = text(row.url);
    if (!name || !tagline || !url) return null;
    const entry: ArchiveEntry = { name, tagline, url };
    const slug = text(row.slug);
    if (slug) entry.slug = slug;
    if (typeof row.score === 'number' && Number.isFinite(row.score)) entry.score = row.score;
    if (typeof row.votes === 'number' && Number.isFinite(row.votes)) entry.votes = row.votes;
    if (row.sponsored === true) entry.sponsored = true;
    const blurb = text(row.blurb);
    if (blurb) entry.blurb = blurb;
    return entry;
}

function parseEntries(raw: unknown, expected: number): ArchiveEntry[] | null {
    if (!Array.isArray(raw) || raw.length !== expected) return null;
    const entries: ArchiveEntry[] = [];
    for (const row of raw) {
        const entry = parseEntry(row);
        if (!entry) return null;
        entries.push(entry);
    }
    return entries;
}

function parseSponsor(raw: unknown): ArchiveIssue['sponsor'] {
    if (!raw || typeof raw !== 'object') return undefined;
    const row = raw as Record<string, unknown>;
    const name = text(row.name);
    const tagline = text(row.tagline);
    const url = text(row.url);
    if (!name || !tagline || !url) return undefined;
    return { name, tagline, url, sponsored: row.sponsored === true };
}

/**
 * One API row to one archive issue, or null when it must not be shown.
 *
 * The counts are checked again on purpose: the send path builds 5-3-1
 * (backend/src/jobs/send-newsletter.ts:35-43), so a stored issue with a different shape came from
 * a manual write, and the archive is the last place that could publish it.
 */
export function parseArchiveIssue(raw: unknown): ArchiveIssue | null {
    if (!raw || typeof raw !== 'object') return null;
    const row = raw as Record<string, unknown>;
    const number = positiveInt(row.number);
    const slug = text(row.slug);
    const subject = text(row.subject);
    const date = isoDay(row.date);
    const rising = parseEntries(row.rising, 5);
    const deals = parseEntries(row.deals, 3);
    const underdog = parseEntry(row.underdog);
    if (number === null || !slug || !subject || !date || !rising || !deals || !underdog) return null;
    const intro = text(row.intro);
    const sponsor = parseSponsor(row.sponsor);
    return {
        number,
        slug,
        subject,
        date,
        ...(intro ? { intro } : {}),
        rising,
        deals,
        underdog,
        ...(sponsor ? { sponsor } : {}),
    };
}

/**
 * Parse a whole list the way the page consumes it. The checked-in seed and the store's rows both
 * go through this: a malformed seed row is dropped instead of rendering a half issue, and a slug
 * that arrives twice produces one card.
 */
export function parseArchiveIssues(rows: unknown[]): ArchiveIssue[] {
    const seen = new Set<string>();
    const issues: ArchiveIssue[] = [];
    for (const raw of rows) {
        const issue = parseArchiveIssue(raw);
        if (!issue || seen.has(issue.slug)) continue;
        seen.add(issue.slug);
        issues.push(issue);
    }
    return issues;
}

/**
 * Merge API issues over the static seed.
 *
 * A seed issue the API also has is replaced in place with the store's wording (the store is the
 * newer truth); an API-only issue is appended. The result sorts newest first, matching the page.
 */
export function mergeIssues(seed: ArchiveIssue[], rows: unknown[]): ArchiveIssue[] {
    const incoming: ArchiveIssue[] = [];
    const seen = new Set<string>();
    for (const raw of rows) {
        const issue = parseArchiveIssue(raw);
        if (!issue || seen.has(issue.slug)) continue;
        seen.add(issue.slug);
        incoming.push(issue);
    }

    const bySlug = new Map(incoming.map((issue) => [issue.slug, issue]));
    const merged = seed.map((issue) => {
        const replacement = bySlug.get(issue.slug);
        if (!replacement) return issue;
        bySlug.delete(issue.slug);
        return replacement;
    });
    for (const issue of incoming) {
        if (bySlug.has(issue.slug)) merged.push(issue);
    }
    return merged.slice().sort((a, b) => b.number - a.number);
}

/** A page size the route accepts; one page covers the archive for years. */
export const ARCHIVE_PAGE_SIZE = 50;

/** How long a build waits on the store before falling back. A half-open socket must not hang a build. */
const FETCH_TIMEOUT_MS = 5_000;

/**
 * One endpoint, one request per build. Several pages render the archive and the global rate limit
 * is 100/min (docs/API.md), so a fetch per page 429s a long archive and silently ships it short.
 * The cache lives for one process: a production build starts clean, and a dev server is restarted
 * after the store returns, so a failed read is never served to a later build.
 */
const issueRequests = new Map<string, Promise<unknown[] | null>>();
const implIds = new WeakMap<typeof fetch, number>();
let nextImplId = 1;

function implId(fetchImpl: typeof fetch): number {
    const existing = implIds.get(fetchImpl);
    if (existing !== undefined) return existing;
    const id = nextImplId;
    nextImplId += 1;
    implIds.set(fetchImpl, id);
    return id;
}

/**
 * Fetch the archive rows. Returns null - never throws - when the store cannot answer, so a build
 * never fails because a database is down; the caller falls back to the seed. The fallback and any
 * possible truncation are announced once so the build log says why.
 */
export function fetchIssueRows(
    apiBase: string,
    fetchImpl: typeof fetch = fetch,
    log: (line: string) => void = (line) => console.warn(line),
): Promise<unknown[] | null> {
    const base = apiBase.trim().replace(/\/+$/, '');
    if (!base) return Promise.resolve(null);
    const key = `${base}#${implId(fetchImpl)}`;
    let pending = issueRequests.get(key);
    if (!pending) {
        pending = loadIssueRows(base, fetchImpl, log);
        issueRequests.set(key, pending);
    }
    return pending;
}

async function loadIssueRows(
    base: string,
    fetchImpl: typeof fetch,
    log: (line: string) => void,
): Promise<unknown[] | null> {
    try {
        const response = await fetchImpl(`${base}/api/newsletter/issues?limit=${ARCHIVE_PAGE_SIZE}`, {
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!response.ok) {
            log(`newsletter archive read answered ${response.status}; falling back to the seed`);
            return null;
        }
        const body = (await response.json()) as { issues?: unknown };
        if (!Array.isArray(body?.issues)) {
            log('newsletter archive read did not answer an issue list; falling back to the seed');
            return null;
        }
        // No paging scheme yet: a full page may have cut off an issue that was already sent, which
        // would take it off the archive. Say so instead of shipping it quietly.
        if (body.issues.length >= ARCHIVE_PAGE_SIZE) {
            log(`newsletter archive page is full (${ARCHIVE_PAGE_SIZE}); an older issue may be missing`);
        }
        return body.issues;
    } catch (err) {
        const reason = err instanceof Error ? err.message : 'unknown error';
        log(`newsletter archive read failed (${reason}); falling back to the seed`);
        return null;
    }
}
