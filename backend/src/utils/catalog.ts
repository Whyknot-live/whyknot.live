/**
 * Public catalog projection for approved submissions.
 *
 * The public site is static, so it cannot read Mongo itself; these helpers are the one place that
 * decides which stored submission may be seen and which fields leave the server. Everything else
 * on a submission (review reason, reviewer, tokens) stays inside the admin surface.
 *
 * Vocabulary from `backend/src/routes/admin.ts:481`: queued / approved / changes_requested / rejected.
 */

import type { VotesBySource } from './votes';

export const PUBLIC_SUBMISSION_STATUS = 'approved';

/** The fields the catalog page needs. A whitelist, never a spread of the stored document. */
export interface PublicLaunch {
    slug: string;
    name: string;
    tagline: string;
    url: string;
    topics: string[];
    makerHandle: string | null;
    slotDate: string | null;
    publishedAt: string | null;
    /** Recorded by the vote route; 0 when nobody has voted, which is a real count. */
    votes: number;
    comments: number;
    /** The verified/unverified split the published weights are applied to. Null when unknown. */
    votesBySource: VotesBySource | null;
}

export interface SubmissionLike {
    slug?: unknown;
    name?: unknown;
    tagline?: unknown;
    url?: unknown;
    topics?: unknown;
    makerHandle?: unknown;
    status?: unknown;
    slotDate?: unknown;
    createdAt?: unknown;
    votes?: unknown;
    comments?: unknown;
    votesBySource?: unknown;
}

function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function isoDate(value: unknown): string | null {
    if (value instanceof Date) return Number.isNaN(value.valueOf()) ? null : value.toISOString();
    const asText = text(value);
    if (!asText) return null;
    const parsed = new Date(asText);
    return Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString();
}

/** A recorded count, or 0. A stored `-3` or `"12"` is not a count, so it never reaches a page. */
function count(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

/**
 * The per-source tally, or null.
 *
 * Only the two sources `utils/votes.ts` gives a weight to are copied out. A third key would
 * publish a kind of vote the methodology page does not describe, so it is dropped at the boundary
 * rather than refused later by `weightedVotes`.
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
 * One stored submission to one public launch, or null when it is not public.
 * A document missing its slug, name or tagline is refused rather than half-rendered.
 */
export function toPublicLaunch(doc: SubmissionLike | null | undefined): PublicLaunch | null {
    if (!doc) return null;
    if (doc.status !== PUBLIC_SUBMISSION_STATUS) return null;
    const slug = text(doc.slug);
    const name = text(doc.name);
    const tagline = text(doc.tagline);
    if (!slug || !name || !tagline) return null;
    const topics = Array.isArray(doc.topics)
        ? doc.topics.filter((topic): topic is string => typeof topic === 'string')
        : [];
    return {
        slug,
        name,
        tagline,
        url: text(doc.url) ?? '',
        topics,
        makerHandle: text(doc.makerHandle),
        slotDate: text(doc.slotDate),
        publishedAt: isoDate(doc.createdAt),
        votes: count(doc.votes),
        comments: count(doc.comments),
        votesBySource: voteTally(doc.votesBySource),
    };
}

/** The catalog order: the newest launch day first, then the name, so the list is stable. */
export function sortPublicLaunches(launches: PublicLaunch[]): PublicLaunch[] {
    return launches.slice().sort((a, b) => {
        const day = (b.slotDate ?? '').localeCompare(a.slotDate ?? '');
        return day !== 0 ? day : a.name.localeCompare(b.name);
    });
}

export const DEFAULT_PAGE_SIZE = 24;
export const MAX_PAGE_SIZE = 60;
/** Paging past this is a bot or a mistake: the server never scans an unbounded number of rows. */
export const MAX_OFFSET = 10_000;

/** Clamp untrusted paging input. A page size or offset the client picks is never trusted. */
export function pageWindow(rawLimit: string | null, rawOffset: string | null): { limit: number; offset: number } {
    const limit = Number.parseInt(rawLimit ?? '', 10);
    const offset = Number.parseInt(rawOffset ?? '', 10);
    return {
        limit: Number.isFinite(limit) && limit > 0 ? Math.min(limit, MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE,
        offset: Number.isFinite(offset) && offset > 0 ? Math.min(offset, MAX_OFFSET) : 0,
    };
}
