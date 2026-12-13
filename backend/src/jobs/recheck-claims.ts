/**
 * Approved-claim recheck (GOAL-14): re-run the live token check for approved
 * claims so badges can go `stale` (token gone) or `expired` (no passing
 * recheck within 90 days, derived in `routes/claim.ts`).
 *
 * Injection shape mirrors `jobs/send-watch-alerts.ts`: the db slice, the
 * checker and the clock are deps, so tests prove pass/fail/ordering/cap
 * without network or Mongo. The admin flush endpoint
 * (`POST /admin/claims/recheck`) is the scheduler — there is no cron.
 *
 * The token is passed to the checker and never logged: log lines carry the
 * claimId, domain, method and a token-redacted detail/error only.
 */
import { apiLogger } from '../utils/logger';
import { runCheck as defaultRunCheck, type CheckResult, type ClaimMethod } from '../utils/verify-checks';
import { claimBadgeState } from '../routes/claim';
import { queueVerificationStateAlerts, type WatchAlertsDb } from './send-watch-alerts';
import { siteSlugFromHost } from '../utils/sites';

export const MAX_RECHECK_PER_RUN = 100;

/** The slice of the driver the runner needs, so a test can pass a fake. */
export interface RecheckClaimsCollection {
    find(filter: Record<string, unknown>): { toArray(): Promise<Record<string, unknown>[]> };
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
    ): Promise<{ matchedCount?: number; modifiedCount?: number }>;
}

export interface RecheckClaimsDb {
    collection(name: string): RecheckClaimsCollection;
}

export type RecheckRunCheck = (method: ClaimMethod, domain: string, token: string) => Promise<CheckResult>;

export interface RecheckClaimsDeps {
    runCheck?: RecheckRunCheck;
    now?: () => Date;
    limit?: number;
}

export interface RecheckResult {
    checked: number;
    passed: number;
    failed: number;
    /** Approved claims not attempted because this run hit the cap. */
    skipped: number;
}

function validTime(value: unknown): number | null {
    if (value instanceof Date) return Number.isNaN(value.valueOf()) ? null : value.valueOf();
    if (typeof value === 'string' || typeof value === 'number') {
        const t = new Date(value).valueOf();
        return Number.isNaN(t) ? null : t;
    }
    return null;
}

function redactToken(text: string, token: string): string {
    return token ? text.split(token).join('[redacted]') : text;
}

/** Oldest `lastCheckedAt` first, never-checked (missing) first; claimId breaks ties. */
function byOldestChecked(a: Record<string, unknown>, b: Record<string, unknown>): number {
    const ta = validTime(a.lastCheckedAt);
    const tb = validTime(b.lastCheckedAt);
    if (ta === null && tb === null) return String(a.claimId ?? '').localeCompare(String(b.claimId ?? ''));
    if (ta === null) return -1;
    if (tb === null) return 1;
    if (ta !== tb) return ta - tb;
    return String(a.claimId ?? '').localeCompare(String(b.claimId ?? ''));
}

/**
 * Re-run the live check for up to `limit` approved claims, oldest-checked
 * first. A pass stamps `lastCheckedAt`/`lastCheckOk`/`lastPassAt`; a fail
 * stamps the first two and keeps `lastPassAt`. A per-claim throw — from the
 * checker or from the write — is logged (token-redacted), counted failed,
 * and never stops the run.
 */
export async function recheckApprovedClaims(db: RecheckClaimsDb, deps: RecheckClaimsDeps = {}): Promise<RecheckResult> {
    const runCheck = deps.runCheck ?? defaultRunCheck;
    const now = deps.now ?? (() => new Date());
    const rawLimit = deps.limit ?? MAX_RECHECK_PER_RUN;
    const limit = Number.isFinite(rawLimit)
        ? Math.min(MAX_RECHECK_PER_RUN, Math.max(1, Math.floor(rawLimit)))
        : MAX_RECHECK_PER_RUN;

    const approved = await db.collection('claims').find({ status: 'approved' }).toArray();
    const batch = [...approved].sort(byOldestChecked).slice(0, limit);

    let passed = 0;
    let failed = 0;
    for (const claim of batch) {
        const claimId = String(claim.claimId ?? '');
        const domain = String(claim.domain ?? '');
        const method = claim.method as ClaimMethod;
        const token = String(claim.token ?? '');
        let result: CheckResult;
        try {
            result = await runCheck(method, domain, token);
        } catch (err) {
            failed += 1;
            apiLogger.error('claim recheck threw; claim left unchanged', {
                job: 'recheck-claims',
                claimId,
                domain,
                method,
                error: redactToken(err instanceof Error ? err.message : 'Unknown error', token),
            });
            continue;
        }
        const at = now();
        const beforeState = claimBadgeState(claim, at);
        const set: Record<string, unknown> = {
            lastCheckedAt: at,
            lastCheckOk: result.ok,
            updatedAt: at,
        };
        if (result.ok) set.lastPassAt = at;
        // F1 (review round 2): the write is per-claim isolated too — a throw
        // here counts failed (the check result was not recorded) and the run
        // continues with the next claim instead of aborting.
        try {
            await db.collection('claims').updateOne({ claimId, status: 'approved' }, { $set: set });
        } catch (err) {
            failed += 1;
            apiLogger.error('claim recheck write failed; continuing', {
                job: 'recheck-claims',
                claimId,
                domain,
                method,
                error: redactToken(err instanceof Error ? err.message : 'Unknown error', token),
            });
            continue;
        }
        // Verification-state slice (gap 4): a recheck that actually flips the derived
        // badge state claims watch alerts for the site's watchers. Failure here never
        // fails the recheck (mail failures never fail their trigger, house rule).
        try {
            const afterState = claimBadgeState({ ...claim, ...set }, at);
            if (afterState !== beforeState) {
                await queueVerificationStateAlerts(
                    db as unknown as WatchAlertsDb,
                    {
                        slug: siteSlugFromHost(domain),
                        claimId,
                        fromState: beforeState,
                        toState: afterState,
                        at,
                    },
                    { now: () => at },
                );
            }
        } catch (err) {
            apiLogger.warn('verification alert claim failed; recheck unaffected', {
                job: 'recheck-claims',
                claimId,
                domain,
                error: redactToken(err instanceof Error ? err.message : 'Unknown error', token),
            });
        }
        if (result.ok) {
            passed += 1;
        } else {
            failed += 1;
            apiLogger.warn('claim recheck did not pass', {
                job: 'recheck-claims',
                claimId,
                domain,
                method,
                detail: redactToken(result.detail, token),
            });
        }
    }

    return { checked: batch.length, passed, failed, skipped: approved.length - batch.length };
}
