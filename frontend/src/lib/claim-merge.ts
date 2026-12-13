/**
 * Approved-claim merge: an approved domain claim raises a badge.
 *
 * A claim is started and checked by the backend (`backend/src/routes/claim.ts`) and approved in the
 * admin panel (`backend/src/routes/admin.ts:431-441`). Until this module nothing read the `claims`
 * collection back, so approval changed no profile and no badge: the badge came only from the
 * checked-in content (`frontend/src/lib/content.ts:140-151`, `frontend/src/lib/domain-claim.ts:31-40`),
 * which a route cannot write because it is build-time JSON (`frontend/src/content.config.ts:88-92`).
 *
 * The rules, and why each is there:
 *
 * - approval is the only thing that raises a badge here, and it can only raise: a hand-set content
 *   claim keeps working, and a missing or malformed row lowers nothing;
 * - a claim verifies only the profile it belongs to: the maker's own handle, and a domain that
 *   normalises to the host that profile already publishes. A maker with no recorded domain takes the
 *   approved one, because the approval is the record of it;
 * - a site is matched by its published URL host, under the same normalisation the badge itself uses
 *   (`frontend/src/lib/domain-claim.ts:20-29`);
 * - invalid rows are skipped, never guessed at, and the inputs are never mutated.
 *
 * Pure: no Astro, no network, no database.
 */

/** Badge states a store claim can carry after recheck (GOAL-14). */
export type ClaimBadgeState = 'verified' | 'stale' | 'expired' | 'failed';

/** The verify-state field rows carry into the pages: recheck states plus unverified. */
export type ClaimVerifyState = ClaimBadgeState | 'unverified';

export interface ApprovedClaim {
    makerHandle: string;
    domain: string;
    method: 'dns' | 'file' | 'meta';
    reviewedAt: Date;
    /** Derived server-side at read time (`claimBadgeState` in the backend). */
    badgeState: ClaimBadgeState;
    /** The last passing check instant; falls back to `reviewedAt` on pre-recheck rows. */
    lastPassAt: Date;
}

export interface ClaimableMaker {
    slug: string;
    domain?: string;
    verified: boolean;
    verifiedAt?: Date;
    verifyState?: ClaimVerifyState;
}

export interface ClaimableSite {
    url: string;
    verified: boolean;
    verifiedAt?: Date;
    verifyState?: ClaimVerifyState;
}

/**
 * The state a badge shows for a row: its `verifyState`, or the boolean fallback
 * the badges themselves use (`SiteCard.astro`, `MakerCard` callers).
 *
 * `verified` alone is not that state: `applyVerifiedClaims` below sets it true
 * for every approved claim, including a recheck-lapsed one whose badgeState is
 * `expired`/`stale`/`failed`. Any surface that filters, ranks or pitches on the
 * boolean alone therefore describes a lapsed profile as currently verified.
 */
export function effectiveVerifyState(row: { verified: boolean; verifyState?: ClaimVerifyState }): ClaimVerifyState {
    return row.verifyState ?? (row.verified ? 'verified' : 'unverified');
}

/** True only when the effective state is `verified` — the /verified directory's rule. */
export function isCurrentlyVerified(row: { verified: boolean; verifyState?: ClaimVerifyState }): boolean {
    return effectiveVerifyState(row) === 'verified';
}

/** A verification that was real and has since lapsed: expired, stale or failed. */
export function isLapsedVerification(row: { verified: boolean; verifyState?: ClaimVerifyState }): boolean {
    const state = effectiveVerifyState(row);
    return state === 'expired' || state === 'stale' || state === 'failed';
}

/**
 * Score order with lapsed-verification rows after every current row, so a ranked
 * surface never podiums an expired/stale/failed profile above a current one.
 * Score still decides inside each group; `tiebreak` decides equal scores.
 */
export function rankByScoreTrustFirst<T extends { score: number; verified: boolean; verifyState?: ClaimVerifyState }>(
    rows: readonly T[],
    tiebreak?: (a: T, b: T) => number,
): T[] {
    return [...rows].sort(
        (a, b) =>
            Number(isLapsedVerification(a)) - Number(isLapsedVerification(b)) ||
            b.score - a.score ||
            (tiebreak?.(a, b) ?? 0),
    );
}

const HANDLE_RE = /^[A-Za-z0-9_-]{1,64}$/;
const METHODS = new Set(['dns', 'file', 'meta']);

export function bareHost(url: string): string {
    try {
        return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
        return '';
    }
}

export function bareDomain(domain: string): string {
    return domain
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .replace(/\/.*$/, '')
        .replace(/^www\./, '')
        .replace(/\.+$/, '');
}

/**
 * One API row to one approved claim, or null when it must not verify anything.
 *
 * `reviewedAt` is required: a claim with no approval day cannot be shown as "verified since", and
 * the row would come from a different shape.
 */
export function parseApprovedClaim(raw: unknown): ApprovedClaim | null {
    if (!raw || typeof raw !== 'object') return null;
    const row = raw as Record<string, unknown>;
    const makerHandle = typeof row.makerHandle === 'string' ? row.makerHandle.trim() : '';
    if (!HANDLE_RE.test(makerHandle)) return null;
    const domain = typeof row.domain === 'string' ? bareDomain(row.domain) : '';
    if (!domain || !domain.includes('.')) return null;
    const method = typeof row.method === 'string' ? row.method.trim().toLowerCase() : '';
    if (!METHODS.has(method)) return null;
    const stamp = row.reviewedAt;
    const reviewedAt = stamp instanceof Date ? stamp : new Date(String(stamp ?? ''));
    if (Number.isNaN(reviewedAt.valueOf())) return null;
    // GOAL-14 recheck fields are additive: an older row without them derives
    // `verified` from its approval day. An unknown state never guesses a
    // lapsed badge — it derives the same safe default.
    const badgeRaw = typeof row.badgeState === 'string' ? row.badgeState.trim().toLowerCase() : '';
    const badgeState: ClaimBadgeState =
        badgeRaw === 'stale' || badgeRaw === 'expired' || badgeRaw === 'failed' ? badgeRaw : 'verified';
    const passStamp = row.lastPassAt;
    const parsedPass = passStamp instanceof Date ? passStamp : new Date(String(passStamp ?? ''));
    const lastPassAt = Number.isNaN(parsedPass.valueOf()) ? reviewedAt : parsedPass;
    return { makerHandle, domain, method: method as ApprovedClaim['method'], reviewedAt, badgeState, lastPassAt };
}

function parsedClaims(rows: readonly unknown[] | null | undefined): ApprovedClaim[] {
    if (!Array.isArray(rows)) return [];
    const out: ApprovedClaim[] = [];
    for (const raw of rows) {
        const claim = parseApprovedClaim(raw);
        if (claim) out.push(claim);
    }
    return out;
}

/** The newest approval per key, since a retried approval leaves two rows for one claim. */
function newestBy(claims: ApprovedClaim[], key: (claim: ApprovedClaim) => string): Map<string, ApprovedClaim> {
    const map = new Map<string, ApprovedClaim>();
    for (const claim of claims) {
        const held = map.get(key(claim));
        if (!held || claim.reviewedAt > held.reviewedAt) map.set(key(claim), claim);
    }
    return map;
}

/** Every approval for one handle, at any typing of it: only the newest matching one raises a badge. */
function claimsByHandle(claims: ApprovedClaim[]): Map<string, ApprovedClaim[]> {
    const map = new Map<string, ApprovedClaim[]>();
    for (const claim of claims) {
        const key = claim.makerHandle.toLowerCase();
        const held = map.get(key);
        if (held) held.push(claim);
        else map.set(key, [claim]);
    }
    return map;
}

/**
 * New arrays with approved claims applied. Never mutates, never lowers a badge, and preserves object
 * identity for every row the claims do not touch, so a caller can diff cheaply.
 */
export function applyVerifiedClaims<M extends ClaimableMaker, S extends ClaimableSite>(
    makers: readonly M[],
    sites: readonly S[],
    rows: readonly unknown[],
): { makers: M[]; sites: S[] } {
    const claims = parsedClaims(rows);
    if (claims.length === 0) return { makers: [...makers], sites: [...sites] };

    const byHandle = claimsByHandle(claims);
    const byDomain = newestBy(claims, (claim) => claim.domain);

    const nextMakers = makers.map((maker) => {
        if (maker.verified) return maker;
        // A claim stores the handle as it was typed; the profile slug is lowercase. Matching both
        // lowercased still only raises a badge, and a missed match would leave approval invisible.
        const candidates = byHandle.get(maker.slug.toLowerCase());
        if (!candidates) return maker;
        const own = maker.domain ? bareDomain(maker.domain) : '';
        // A maker who already publishes a domain only verifies for that domain; one who publishes
        // none takes the approved claim as the record of it. A newer approval for some other domain
        // is not evidence about this profile, so it never hides an older one that matches.
        let claim: ApprovedClaim | null = null;
        for (const candidate of candidates) {
            if (own && candidate.domain !== own) continue;
            if (!claim || candidate.reviewedAt > claim.reviewedAt) claim = candidate;
        }
        if (!claim) return maker;
        // The badge date is the last pass, not the approval: a stale/expired
        // badge must show the day it last passed, per VerifyBadge's contract.
        return {
            ...maker,
            domain: own || claim.domain,
            verified: true,
            verifyState: claim.badgeState,
            verifiedAt: claim.lastPassAt ?? claim.reviewedAt,
        };
    });

    const nextSites = sites.map((site) => {
        if (site.verified) return site;
        const host = bareHost(site.url);
        if (!host) return site;
        const claim = byDomain.get(host);
        if (!claim) return site;
        return {
            ...site,
            verified: true,
            verifyState: claim.badgeState,
            verifiedAt: claim.lastPassAt ?? claim.reviewedAt,
        };
    });

    return { makers: nextMakers, sites: nextSites };
}

/** Approved claims, newest approval first, capped so a read can never grow unbounded. */
export const VERIFIED_CLAIMS_PAGE = 500;

/** How long a build waits on the store before falling back. A half-open socket must not hang a build. */
const FETCH_TIMEOUT_MS = 5_000;

/**
 * One endpoint, one request per build. Every page that shows a maker asks for this list, and the
 * global rate limit is 100/min (docs/API.md), so per-page fetches would 429 a populated store and
 * silently ship a build with badges missing. The promise is cached at module scope — including the
 * in-flight one — so fifty pages share a single request. The cache lives for one process: a
 * production build starts clean, and a dev server is restarted after the store returns, so a failed
 * read is never served to a later build.
 */
const claimRequests = new Map<string, Promise<unknown[] | null>>();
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
 * Fetch the approved claims. Returns null - never throws - when the store cannot answer, so a build
 * never fails because a database is down; the caller falls back to the checked-in content. The
 * fallback is announced once, with the reason, so a build log shows why badges went missing.
 */
export function fetchApprovedClaims(
    apiBase: string,
    fetchImpl: typeof fetch = fetch,
    log: (line: string) => void = (line) => console.warn(line),
): Promise<unknown[] | null> {
    const base = apiBase.trim().replace(/\/+$/, '');
    if (!base) return Promise.resolve(null);
    const key = `${base}#${implId(fetchImpl)}`;
    let pending = claimRequests.get(key);
    if (!pending) {
        pending = loadApprovedClaims(base, fetchImpl, log);
        claimRequests.set(key, pending);
    }
    return pending;
}

async function loadApprovedClaims(
    base: string,
    fetchImpl: typeof fetch,
    log: (line: string) => void,
): Promise<unknown[] | null> {
    try {
        const response = await fetchImpl(`${base}/api/claims/verified?limit=${VERIFIED_CLAIMS_PAGE}`, {
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (!response.ok) {
            log(`verified claims read answered ${response.status}; falling back to the checked-in content`);
            return null;
        }
        const body = (await response.json()) as { ok?: unknown; claims?: unknown };
        // The endpoint answers `{ ok: false, claims: [] }` when the store is unreachable, so a build
        // falls back to the checked-in content and says so, rather than silently trusting an empty list.
        if (body?.ok === false) {
            log('verified claims read answered ok=false; falling back to the checked-in content');
            return null;
        }
        if (!Array.isArray(body?.claims)) {
            log('verified claims read did not answer a claim list; falling back to the checked-in content');
            return null;
        }
        // No paging scheme yet: a full page may have cut off an approved claim, which would take a
        // live badge off the site. Say so instead of shipping it quietly.
        if (body.claims.length >= VERIFIED_CLAIMS_PAGE) {
            log(`verified claims page is full (${VERIFIED_CLAIMS_PAGE}); an older claim may be missing`);
        }
        return body.claims;
    } catch (err) {
        const reason = err instanceof Error ? err.message : 'unknown error';
        log(`verified claims read failed (${reason}); falling back to the checked-in content`);
        return null;
    }
}
