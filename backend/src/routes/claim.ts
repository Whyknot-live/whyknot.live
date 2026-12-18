import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { bodyLimit } from 'hono/body-limit';
import crypto from 'node:crypto';
import { connectMongo, getDb } from '../utils/mongo';
import { validateEnv } from '../utils/env';
import { connectRedis, rateLimitCheck } from '../utils/redis';
import { getClientAddress } from '../utils/request';
import { apiLogger } from '../utils/logger';
import { sendClaimVerificationEmail } from '../utils/email';
import { verifyMakerSession } from '../utils/maker-session';
import { extractBearerToken, makerSessionSecret } from './submit';
import {
    CLAIM_METHODS,
    DOMAIN_RE,
    buildExpectedValue,
    isBlockedHostname,
    normalizeDomain,
    runCheck,
    verificationFilePath,
    type ClaimMethod,
} from '../utils/verify-checks';

export type ClaimStatus = 'pending' | 'verified' | 'failed' | 'approved' | 'rejected';

export type ClaimDoc = {
    claimId: string;
    makerHandle: string;
    domain: string;
    method: ClaimMethod;
    ownerEmail: string;
    token: string;
    status: ClaimStatus;
    checkLog: Array<{ at: Date; ok: boolean; detail: string }>;
    createdAt: Date;
    updatedAt: Date;
    reviewedAt?: Date;
    // Recheck state (GOAL-14): absent on pre-recheck rows, where approval
    // (`reviewedAt`, mirrored into `lastPassAt` at approval) is the last pass.
    lastCheckedAt?: Date;
    lastCheckOk?: boolean;
    lastPassAt?: Date;
};

/** The slice of the driver these routes need, so a test can hand over a fake. */
export interface ClaimCollection {
    insertOne(doc: ClaimDoc): Promise<unknown>;
    findOne(filter: Record<string, unknown>): Promise<ClaimDoc | null>;
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<unknown>;
    find(
        filter: Record<string, unknown>,
        options?: { projection?: Record<string, 0 | 1> },
    ): {
        sort(order: Record<string, 1 | -1>): {
            limit(n: number): { toArray(): Promise<ClaimDoc[]> };
        };
    };
}

export interface ClaimDb {
    collection(name: string): ClaimCollection;
}

export interface ClaimDeps {
    /** Resolve the database per request; production connects lazily. */
    db?: () => Promise<ClaimDb>;
    /** Injected so a test can watch the order of the store write and the provider call. */
    sendEmail?: (to: string, doc: ClaimDoc) => Promise<{ ok: boolean; reason?: string }>;
    /** The maker session key; a test signs its own tokens with a fixed secret. */
    secret?: () => string;
    /** Injected so route tests can verify POST /api/claim/check without live DNS/HTTP I/O. */
    runCheck?: typeof runCheck;
}

async function defaultClaimDb(): Promise<ClaimDb> {
    const env = validateEnv();
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB);
    return getDb() as unknown as ClaimDb;
}

function defaultSecret(): string {
    return makerSessionSecret(validateEnv());
}

function tokensMatch(provided: string, expected: string): boolean {
    const a = Buffer.from(provided, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
}

/** Approved claims, newest first, capped: the archive is a list of hosts, not a table dump. */
export const VERIFIED_CLAIMS_MAX = 500;
export const VERIFIED_CLAIMS_DEFAULT = 200;

/** One query value to a page size the read accepts; a missing or silly limit never widens it. */
export function clampVerifiedClaimsLimit(raw: string | undefined): number {
    const parsed = Number.parseInt(raw ?? '', 10);
    if (Number.isNaN(parsed)) return VERIFIED_CLAIMS_DEFAULT;
    return Math.max(1, Math.min(parsed, VERIFIED_CLAIMS_MAX));
}

/**
 * A full page may have cut off an approved claim, and a claim that is missing takes a live badge
 * off a maker's profile. There is no paging scheme yet, so the read says so in one line instead of
 * shipping the loss quietly. Null means the page was not full and nothing can have been dropped.
 */
export function verifiedClaimsTruncationWarning(rowCount: number, limit: number): string | null {
    return rowCount >= limit ? `verified claims page is full (${limit}); an older approved claim may be missing` : null;
}

/** How long a passed check stays fresh without another pass (Jay: 90 days). */
export const CLAIM_BADGE_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;

export type ClaimBadgeState = 'verified' | 'stale' | 'expired' | 'failed';

function validTime(value: unknown): number | null {
    if (value instanceof Date) {
        const t = value.valueOf();
        return Number.isNaN(t) ? null : t;
    }
    if (typeof value === 'string' || typeof value === 'number') {
        const t = new Date(value).valueOf();
        return Number.isNaN(t) ? null : t;
    }
    return null;
}

/**
 * Badge state for an approved store claim at `now` (GOAL-14 recheck).
 *
 * base = `lastPassAt ?? reviewedAt`. A failed latest check after that pass is
 * `stale` — the token is gone, the stronger signal, so it wins over expiry.
 * Otherwise a base more than 90 days old is `expired`; exactly 90 days is
 * still `verified`. With no derivable pass instant the honest fallback is
 * `verified` (approved rows always carry `reviewedAt`).
 *
 * FSA-06: a claim that never passed at all (`lastPassAt` missing) whose latest
 * check failed is `failed` — there was never a verified moment to go stale
 * from. Passed-then-failed stays `stale`.
 *
 * Boundary: this derives only store claims. The checked-in editorial
 * `domainClaim` path on the frontend has no recheck data and never expires
 * here — content republication is its re-attestation.
 */
export function claimBadgeState(
    claim: {
        lastPassAt?: Date | string | null;
        reviewedAt?: Date | string | null;
        lastCheckOk?: boolean | null;
        lastCheckedAt?: Date | string | null;
    },
    now: Date = new Date(),
): ClaimBadgeState {
    const passedAt = validTime(claim.lastPassAt);
    const base = passedAt ?? validTime(claim.reviewedAt);
    const checkedAt = validTime(claim.lastCheckedAt);
    const latestFailed = claim.lastCheckOk === false && checkedAt !== null;
    if (passedAt === null && latestFailed && (base === null || checkedAt > base)) return 'failed';
    if (base === null) return 'verified';
    if (latestFailed && checkedAt > base) return 'stale';
    const nowMs = validTime(now) ?? Date.now();
    if (nowMs - base > CLAIM_BADGE_WINDOW_MS) return 'expired';
    return 'verified';
}

/**
 * The public shape of an approved claim: what a badge needs and nothing else.
 *
 * The collection also holds the owner's email, the verification token and the check log
 * (`claim.ts:29-43`); none of the three leaves the server, and the projection is a whitelist so a
 * field added to `ClaimDoc` later cannot leak by default.
 */
export type VerifiedClaimRow = {
    makerHandle: string;
    domain: string;
    method: ClaimMethod;
    reviewedAt: Date;
    badgeState: ClaimBadgeState;
    lastPassAt: Date;
};

export function verifiedClaimRow(
    claim: Pick<
        ClaimDoc,
        'makerHandle' | 'domain' | 'method' | 'reviewedAt' | 'lastPassAt' | 'lastCheckOk' | 'lastCheckedAt'
    >,
    now: Date = new Date(),
): VerifiedClaimRow | null {
    if (!claim.reviewedAt) return null;
    const lastPassAt = validTime(claim.lastPassAt) !== null ? (claim.lastPassAt as Date) : claim.reviewedAt;
    return {
        makerHandle: claim.makerHandle,
        domain: claim.domain,
        method: claim.method,
        reviewedAt: claim.reviewedAt,
        badgeState: claimBadgeState(claim, now),
        lastPassAt,
    };
}

// One line per process: every build reads this endpoint, and a full page would otherwise print the
// same warning on every request for as long as the store stays above the cap.
let truncationAnnounced = false;

export function createClaimRouter(deps: ClaimDeps = {}): Hono {
    const router = new Hono();
    const resolveDb: () => Promise<ClaimDb> = deps.db ?? defaultClaimDb;
    const sendEmail = deps.sendEmail ?? ((to: string, doc: ClaimDoc) => sendClaimVerificationEmail(to, doc));
    const resolveSecret = deps.secret ?? defaultSecret;
    const checkDomain = deps.runCheck ?? runCheck;

    const MAKER_HANDLE_RE = /^[A-Za-z0-9_-]{1,64}$/;
    const CLAIM_ID_RE = /^[0-9a-f]{24}$/;
    const EMAIL_MAX_LENGTH = 254;

    const startSchema = z.object({
        makerHandle: z.string().trim().min(1).max(64).regex(MAKER_HANDLE_RE, 'invalid_handle'),
        domain: z.string().trim().min(1).max(253),
        method: z.enum(CLAIM_METHODS as unknown as [ClaimMethod, ...ClaimMethod[]]),
        ownerEmail: z.string().trim().email().max(EMAIL_MAX_LENGTH),
    });

    const checkSchema = z.object({
        claimId: z.string().trim().regex(CLAIM_ID_RE, 'invalid_claim_id'),
        claimToken: z.string().trim().min(1).max(128),
    });

    // Local in-memory rate limit state used when Redis is unavailable (mirrors waitlist.ts)
    type LocalRateEntry = { count: number; expiresAt: number };
    const recent = new Map<string, LocalRateEntry>();
    const WINDOW = 60 * 1000; // 1 minute
    const MAX_PER_WINDOW = 10;
    const MAX_TRACKED_IPS = 1000;

    router.use('*', bodyLimit({ maxSize: 16 * 1024 }));

    function pruneRecent(now: number) {
        for (const [ip, entry] of recent) {
            if (entry.expiresAt <= now) {
                recent.delete(ip);
            }
        }
        if (recent.size <= MAX_TRACKED_IPS) {
            return;
        }
        const entries = Array.from(recent.entries());
        entries.sort((a, b) => a[1].expiresAt - b[1].expiresAt);
        for (const [ip] of entries) {
            recent.delete(ip);
            if (recent.size <= MAX_TRACKED_IPS) {
                break;
            }
        }
    }

    async function enforceRateLimit(c: Context): Promise<Response | null> {
        const env = validateEnv();
        const ip = getClientAddress(c);
        const key = `claim:${ip}`;
        const useRedis = env.USE_REDIS_RATE_LIMIT === '1' && env.REDIS_URL;

        if (useRedis && env.REDIS_URL) {
            try {
                await connectRedis(env.REDIS_URL);
                const rateLimit = await rateLimitCheck(key, MAX_PER_WINDOW, 60);
                c.header('X-RateLimit-Limit', String(MAX_PER_WINDOW));
                c.header('X-RateLimit-Remaining', String(rateLimit.remaining));
                c.header('X-RateLimit-Reset', String(rateLimit.resetAt));
                if (!rateLimit.allowed) {
                    apiLogger.warn('Rate limit exceeded', { ip, endpoint: 'claim' });
                    return c.json({ error: 'rate_limited' }, 429);
                }
                return null;
            } catch (redisError) {
                apiLogger.error('Redis rate limit error, falling back to in-memory', {
                    error: redisError instanceof Error ? redisError.message : 'Unknown error',
                });
            }
        }

        const now = Date.now();
        pruneRecent(now);
        const entry = recent.get(key);
        if (!entry || entry.expiresAt <= now) {
            const resetAt = now + WINDOW;
            recent.set(key, { count: 1, expiresAt: resetAt });
            c.header('X-RateLimit-Limit', String(MAX_PER_WINDOW));
            c.header('X-RateLimit-Remaining', String(MAX_PER_WINDOW - 1));
            c.header('X-RateLimit-Reset', String(resetAt));
            return null;
        }
        entry.count += 1;
        c.header('X-RateLimit-Limit', String(MAX_PER_WINDOW));
        c.header('X-RateLimit-Remaining', String(Math.max(0, MAX_PER_WINDOW - entry.count)));
        c.header('X-RateLimit-Reset', String(entry.expiresAt));
        if (entry.count > MAX_PER_WINDOW) {
            apiLogger.warn('Rate limit exceeded (in-memory)', { ip, endpoint: 'claim' });
            return c.json({ error: 'rate_limited' }, 429);
        }
        return null;
    }

    // POST /api/claim/start — open a claim, mint a verification token.
    router.post('/claim/start', async (c) => {
        const limited = await enforceRateLimit(c);
        if (limited) return limited;

        const body = await c.req.json().catch(() => null);
        const parsed = startSchema.safeParse(body);
        if (!parsed.success) {
            apiLogger.debug('Invalid claim start submission', { errors: parsed.error.format() });
            return c.json({ error: 'invalid_request', details: parsed.error.flatten() }, 400);
        }

        const domain = normalizeDomain(parsed.data.domain);
        if (!domain || !DOMAIN_RE.test(domain)) {
            return c.json({ error: 'invalid_domain' }, 400);
        }
        if (isBlockedHostname(domain)) {
            return c.json({ error: 'blocked_domain' }, 400);
        }
        const db = await resolveDb();

        const existingApproved = await db
            .collection('claims')
            .findOne({ makerHandle: parsed.data.makerHandle, status: 'approved' });
        if (existingApproved) {
            const bearerToken = extractBearerToken(c.req.header('Authorization'));
            const session = bearerToken ? await verifyMakerSession(bearerToken, resolveSecret()) : null;
            if (!session || session.makerHandle !== parsed.data.makerHandle) {
                apiLogger.warn('Rejected claim start for already-approved handle', {
                    makerHandle: parsed.data.makerHandle,
                });
                return c.json({ error: 'already_claimed' }, 409);
            }
        }

        const claimId = crypto.randomBytes(12).toString('hex');
        const token = crypto.randomBytes(16).toString('hex');
        const now = new Date();
        const doc: ClaimDoc = {
            claimId,
            makerHandle: parsed.data.makerHandle,
            domain,
            method: parsed.data.method,
            ownerEmail: parsed.data.ownerEmail,
            token,
            status: 'pending',
            checkLog: [],
            createdAt: now,
            updatedAt: now,
        };

        try {
            await db.collection('claims').insertOne(doc);
        } catch (err) {
            apiLogger.error('Claim start insert error', {
                error: err instanceof Error ? err.message : 'Unknown error',
            });
            return c.json({ error: 'server_error' }, 500);
        }

        apiLogger.info('Claim started', {
            claimId,
            makerHandle: doc.makerHandle,
            domain,
            method: doc.method,
        });

        const emailResult = await sendEmail(doc.ownerEmail, doc);

        return c.json(
            {
                ok: true,
                claimId,
                token,
                emailSent: emailResult.ok,
                method: doc.method,
                domain,
                status: 'pending' as ClaimStatus,
                expected: buildExpectedValue(token),
                filePath: verificationFilePath(token),
            },
            201,
        );
    });

    // POST /api/claim/check — run the live DNS/file/meta check for a pending claim.
    router.post('/claim/check', async (c) => {
        const limited = await enforceRateLimit(c);
        if (limited) return limited;

        const body = await c.req.json().catch(() => null);
        const parsed = checkSchema.safeParse(body);
        if (!parsed.success) {
            return c.json({ error: 'invalid_request' }, 400);
        }

        const db = await resolveDb();

        const claim = await db.collection('claims').findOne({ claimId: parsed.data.claimId });
        if (!claim) {
            return c.json({ error: 'claim_not_found' }, 404);
        }
        if (typeof claim.token !== 'string' || !tokensMatch(parsed.data.claimToken, claim.token)) {
            apiLogger.warn('Rejected claim check with invalid token', { claimId: claim.claimId });
            return c.json({ error: 'invalid_claim_token' }, 403);
        }
        if (claim.status === 'approved' || claim.status === 'rejected') {
            return c.json({ ok: true, verified: claim.status === 'approved', status: claim.status });
        }

        const result = await checkDomain(claim.method, claim.domain, claim.token);
        const nextStatus: ClaimStatus = result.ok ? 'verified' : 'failed';
        const now = new Date();

        await db.collection('claims').updateOne(
            { claimId: claim.claimId },
            {
                $set: { status: nextStatus, updatedAt: now },
                $push: { checkLog: { at: now, ok: result.ok, detail: result.detail } },
            },
        );

        apiLogger.info('Claim check completed', {
            claimId: claim.claimId,
            ok: result.ok,
            detail: result.detail,
        });

        return c.json({ ok: true, verified: result.ok, status: nextStatus, detail: result.detail });
    });

    // GET /api/claim/status?makerHandle= — latest claim status for a profile.
    // Never exposes the token or owner email (public endpoint).
    router.get('/claim/status', async (c) => {
        const makerHandle = (c.req.query('makerHandle') ?? '').trim();
        if (!makerHandle || !MAKER_HANDLE_RE.test(makerHandle)) {
            return c.json({ error: 'invalid_handle' }, 400);
        }

        const db = await resolveDb();

        const approved = await db.collection('claims').findOne({ makerHandle, status: 'approved' });

        let claim = approved;
        if (!claim) {
            const latest = await db
                .collection('claims')
                .find({ makerHandle })
                .sort({ createdAt: -1 })
                .limit(1)
                .toArray();
            claim = latest[0] ?? null;
        }

        if (!claim) {
            return c.json({ ok: true, claim: null });
        }

        return c.json({
            ok: true,
            claim: {
                makerHandle: claim.makerHandle,
                domain: claim.domain,
                method: claim.method,
                status: claim.status,
                updatedAt: claim.updatedAt,
                checks: Array.isArray(claim.checkLog) ? claim.checkLog.length : 0,
            },
        });
    });

    // GET /api/claims/verified - every approved claim, for the badge merge at build time.
    // Public on purpose: a verified badge is a public fact, and the site cannot read Mongo.
    router.get('/claims/verified', async (c) => {
        const limit = clampVerifiedClaimsLimit(c.req.query('limit'));
        try {
            const db = await resolveDb();
            // The projection is a whitelist passed to the driver, so the cursor keeps `ClaimDoc` typing and
            // the private fields (`ownerEmail`, `token`, `checkLog`) are never read off the server at all.
            const approved = await db
                .collection('claims')
                .find(
                    { status: 'approved' },
                    {
                        projection: {
                            makerHandle: 1,
                            domain: 1,
                            method: 1,
                            reviewedAt: 1,
                            lastPassAt: 1,
                            lastCheckOk: 1,
                            lastCheckedAt: 1,
                        },
                    },
                )
                .sort({ reviewedAt: -1 })
                .limit(limit)
                .toArray();
            const truncation = verifiedClaimsTruncationWarning(approved.length, limit);
            if (truncation && !truncationAnnounced) {
                truncationAnnounced = true;
                apiLogger.warn(truncation, { limit, rows: approved.length });
            }
            const claims = approved
                .map((claim: ClaimDoc) => verifiedClaimRow(claim))
                .filter((claim: VerifiedClaimRow | null): claim is VerifiedClaimRow => claim !== null);
            return c.json({ ok: true, claims });
        } catch (err) {
            // A build must never fail because the store is down; the caller falls back to content.
            apiLogger.error('Verified claims read error', {
                error: err instanceof Error ? err.message : 'Unknown error',
            });
            return c.json({ ok: false, claims: [] as VerifiedClaimRow[] }, 200);
        }
    });

    return router;
}

export default createClaimRouter();
