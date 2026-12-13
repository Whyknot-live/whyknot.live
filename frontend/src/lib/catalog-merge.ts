/**
 * Build-time catalog merge.
 *
 * The launch pages are built from Astro content collections, which are a static file. Approved
 * submissions live in Mongo and arrive through `GET /api/launches` (backend/src/routes/catalog.ts).
 * This module is the only place that turns an API row into something a page can render, so the
 * rules are testable without a network and without Astro:
 *
 * - an API row must say it is approved, and must carry a slug, a name and a tagline; anything less
 *   is dropped rather than rendered;
 * - an API row with the same slug as a static entry replaces it in place (the store is the newer
 *   truth), and never appears twice;
 * - an API-only row is appended after the static list, so the curated order is untouched;
 * - numbers are only ever the real ones. A stored launch's `votes` and `comments` are the counts the
 *   vote route recorded, and 0 when the store has none; `badge` is 'New' only inside the current
 *   ISO week (the Week board's window) and null outside it, so an old store row never reads as new.
 *
 * Nothing here imports `astro:content` or makes a request: the caller supplies the static list and
 * the rows, so the rules can be tested on a machine that cannot build the site.
 */

import { isNewBadgeFresh } from './launch-badge';
import type { VotesBySource } from './ranking';

/** One row as `GET /api/launches` returns it, before validation. */
export interface ApiLaunchRow {
    slug?: unknown;
    name?: unknown;
    tagline?: unknown;
    url?: unknown;
    topics?: unknown;
    makerHandle?: unknown;
    slotDate?: unknown;
    publishedAt?: unknown;
    status?: unknown;
    votes?: unknown;
    comments?: unknown;
    votesBySource?: unknown;
}

/** A validated API row. */
export interface PublicLaunch {
    slug: string;
    name: string;
    tagline: string;
    url: string;
    topics: string[];
    makerHandle: string | null;
    slotDate: string | null;
    publishedAt: string | null;
    votes: number;
    comments: number;
    votesBySource: VotesBySource | null;
}

/** The shape the launch pages already read. Kept structural so this file does not import Astro. */
export interface LaunchLike {
    slug: string;
    name: string;
    tagline: string;
    maker: string;
    makerHandle?: string;
    url?: string;
    votes: number;
    comments: number;
    votesBySource?: VotesBySource | null;
    rank: number;
    badge: 'New' | 'Screened' | 'Verified' | "Editor's Pick" | null;
    verified: boolean;
    sponsored: boolean;
    publishedAt: Date;
    status: 'scheduled' | 'live' | 'archived';
    [key: string]: unknown;
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function isoDay(value: unknown): string | null {
    const asText = text(value);
    if (!asText) return null;
    // Store slot days as YYYY-MM-DD; refuse anything else rather than guess a timezone.
    return /^\d{4}-\d{2}-\d{2}$/.test(asText) ? asText : null;
}

/**
 * A stored count, or 0.
 *
 * A row that says `-3` or `"12"` is not a count we can render, so it reads 0 rather than NaN or a
 * string on a card. 0 is also the honest answer for a launch nobody has voted on.
 */
function count(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

/**
 * The per-source tally, or null when the row carries none.
 *
 * Only the two sources `VOTE_WEIGHTS` publishes a number for are copied: a third key would name a
 * kind of vote the methodology page does not describe, and `weightedVotes` refuses it at render
 * time, so it is dropped here instead of breaking a page.
 */
function voteTally(value: unknown): VotesBySource | null {
    if (!value || typeof value !== 'object') return null;
    const raw = value as Record<string, unknown>;
    const out: VotesBySource = {};
    let seen = false;
    for (const source of ['verified', 'unverified'] as const) {
        if (raw[source] === undefined) continue;
        out[source] = count(raw[source]);
        seen = true;
    }
    return seen ? out : null;
}

/**
 * One API row to one validated launch, or null when it must not be shown.
 * The status check repeats the server's filter on purpose: the site is the last place that could
 * turn an unapproved listing into a public page, so it refuses instead of trusting the payload.
 */
export function parsePublicLaunch(raw: unknown): PublicLaunch | null {
    if (!raw || typeof raw !== 'object') return null;
    const row = raw as ApiLaunchRow;
    if (row.status !== undefined && row.status !== 'approved') return null;
    const slug = text(row.slug);
    const name = text(row.name);
    const tagline = text(row.tagline);
    if (!slug || !name || !tagline) return null;
    const topics = Array.isArray(row.topics)
        ? row.topics.filter((topic): topic is string => typeof topic === 'string' && topic.trim().length > 0)
        : [];
    return {
        slug,
        name,
        tagline,
        url: text(row.url) ?? '',
        topics,
        makerHandle: text(row.makerHandle),
        slotDate: isoDay(row.slotDate),
        publishedAt: (() => {
            const asText = text(row.publishedAt);
            if (!asText) return null;
            const parsed = new Date(asText);
            return Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString();
        })(),
        votes: count(row.votes),
        comments: count(row.comments),
        votesBySource: voteTally(row.votesBySource),
    };
}

/**
 * A validated launch as a board entry.
 *
 * `badge` is 'New' only when the launch was published in the current ISO week
 * (`isNewBadgeFresh`, launch-badge.ts — Monday 00:00 UTC inclusive to now, the
 * Week board's window); outside that week it is null, because the store records
 * an approval, not a screening score, and inventing 'Screened' for an old row
 * would claim an audit that never happened. `votes`, `comments` and the
 * per-source tally are the store's own counts, carried exactly as served and 0
 * when the store has none - the vote route is now the only writer, so there is
 * nothing to invent.
 */
export function launchFromPublic(launch: PublicLaunch, rank: number, now: Date): LaunchLike {
    const day = launch.slotDate;
    const published = day ? new Date(`${day}T00:00:00Z`) : launch.publishedAt ? new Date(launch.publishedAt) : null;
    if (!published || Number.isNaN(published.valueOf())) {
        // No date at all: the row cannot be placed on a board. Callers drop it.
        throw new Error(`catalog: launch ${launch.slug} has no usable date`);
    }
    const today = now.toISOString().slice(0, 10);
    return {
        slug: launch.slug,
        name: launch.name,
        tagline: launch.tagline,
        maker: launch.makerHandle ?? 'Independent maker',
        makerHandle: launch.makerHandle ?? undefined,
        url: launch.url || undefined,
        votes: launch.votes,
        comments: launch.comments,
        votesBySource: launch.votesBySource,
        rank,
        badge: isNewBadgeFresh(published, now) ? 'New' : null,
        verified: false,
        sponsored: false,
        publishedAt: published,
        status: day && day > today ? 'scheduled' : 'live',
        topics: launch.topics,
    };
}

/**
 * Merge API rows into the static list.
 *
 * Static order is kept: a curated entry that the store also has is replaced in place by the store's
 * wording, and a store-only launch is appended with the next rank. Rows the store returns twice, or
 * that fail validation, never produce a second card.
 */
export function mergeLaunches<T extends LaunchLike>(staticLaunches: T[], rows: unknown[], now: Date): LaunchLike[] {
    const incoming: LaunchLike[] = [];
    const seen = new Set<string>();
    for (const raw of rows) {
        const parsed = parsePublicLaunch(raw);
        if (!parsed || seen.has(parsed.slug)) continue;
        seen.add(parsed.slug);
        try {
            incoming.push(launchFromPublic(parsed, 0, now));
        } catch {
            // A row with no usable date is dropped, not rendered at the top of the board.
        }
    }

    const bySlug = new Map(incoming.map((launch) => [launch.slug, launch]));
    const merged: LaunchLike[] = staticLaunches.map((entry) => {
        const replacement = bySlug.get(entry.slug);
        if (!replacement) return entry;
        bySlug.delete(entry.slug);
        // Keep the curated placement (rank, badge, story); take the store's public wording.
        //
        // The counts are the exception: a vote is only real if the store recorded it, so the
        // store's numbers replace a curated seed rather than adding to it - two numbers added
        // would count votes nobody cast.
        return {
            ...entry,
            name: replacement.name,
            tagline: replacement.tagline,
            votes: replacement.votes,
            comments: replacement.comments,
            votesBySource: replacement.votesBySource,
            ...(replacement.url ? { url: replacement.url } : {}),
            ...(replacement.makerHandle ? { makerHandle: replacement.makerHandle } : {}),
        };
    });

    let nextRank = merged.reduce((max, launch) => Math.max(max, launch.rank), 0) + 1;
    for (const launch of incoming) {
        if (!bySlug.has(launch.slug)) continue;
        merged.push({ ...launch, rank: nextRank });
        nextRank += 1;
    }
    return merged;
}

/** A page size the store accepts, one page is enough for a build. */
export const CATALOG_PAGE_SIZE = 60;

/** How long a build waits on the store before falling back. A half-open socket must not hang a build. */
const FETCH_TIMEOUT_MS = 5_000;

/**
 * One endpoint, one request per build. The board is rendered on many pages and the global rate
 * limit is 100/min (docs/API.md), so a fetch per page 429s a full catalog and silently ships a
 * board with launches missing. The in-flight promise is cached at module scope and shared. The cache
 * lives for one process: a production build starts clean, and a dev server is restarted after the
 * store returns, so a failed read is never served to a later build.
 */
const catalogRequests = new Map<string, Promise<unknown[] | null>>();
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
 * Fetch the approved catalog. Returns null - never throws - when the store cannot answer, so a
 * build never fails because a database is down; the caller falls back to the static collection. The
 * fallback, and any possible truncation, is announced once so the build log says why.
 */
export function fetchCatalogLaunches(
    apiBase: string,
    fetchImpl: typeof fetch = fetch,
    log: (line: string) => void = (line) => console.warn(line),
): Promise<unknown[] | null> {
    const base = apiBase.trim().replace(/\/+$/, '');
    if (!base) return Promise.resolve(null);
    const key = `${base}#${implId(fetchImpl)}`;
    let pending = catalogRequests.get(key);
    if (!pending) {
        pending = loadCatalogLaunches(base, fetchImpl, log);
        catalogRequests.set(key, pending);
    }
    return pending;
}

async function loadCatalogLaunches(
    base: string,
    fetchImpl: typeof fetch,
    log: (line: string) => void,
): Promise<unknown[] | null> {
    try {
        const response = await fetchImpl(`${base}/api/launches?limit=${CATALOG_PAGE_SIZE}`, {
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!response.ok) {
            log(`catalog read answered ${response.status}; falling back to the checked-in board`);
            return null;
        }
        const body = (await response.json()) as { launches?: unknown };
        if (!Array.isArray(body?.launches)) {
            log('catalog read did not answer a launch list; falling back to the checked-in board');
            return null;
        }
        // No paging scheme yet: a full page may have cut off a launch that was already published,
        // which would take a live listing off the site. Say so instead of shipping it quietly.
        if (body.launches.length >= CATALOG_PAGE_SIZE) {
            log(`catalog page is full (${CATALOG_PAGE_SIZE}); an older launch may be missing`);
        }
        return body.launches;
    } catch (err) {
        const reason = err instanceof Error ? err.message : 'unknown error';
        log(`catalog read failed (${reason}); falling back to the checked-in board`);
        return null;
    }
}
