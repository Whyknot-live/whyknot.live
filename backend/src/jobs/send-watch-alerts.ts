/**
 * Watch-alert delivery (GOAL-10 slice A + gap-4 slices): per-type emails via an
 * insert-first outbox. Event types: `reviews` (slice A), `score` (a rescan
 * actually moved the stored score) and `verification` (a recheck actually
 * flipped the derived badge state) — each claimed only at its existing
 * transition site, on the same fence. `digest` has no honest event source or
 * trigger today (no scheduler may be invented for it), so it stays deferred:
 * no digest row is ever claimed here. Per Jay's 11 Dec ruling: email, double
 * opt-in, deduped, signed per-type unsubscribe.
 *
 * Flow: moderation claims a fan-out by inserting one `pending` row per
 * eligible address into `watch_alert_sends` (unique slug+alertKey+eventId+
 * email — the same address watching from two devices inserts once), then
 * sends inline, sequential, capped at the Resend free tier's daily allowance
 * per run. Anything left pending (mail disabled, provider down, cap) is
 * drained later by the admin flush endpoint. Mail failures never fail the
 * moderation that triggered them; they are logged loudly.
 *
 * Injection shape mirrors `jobs/send-newsletter.ts` so tests prove the
 * queue/send logic without a live provider.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { buildWatchAlertHtml, buildWatchAlertText } from '../templates/watch-alert';
import { getSiteBase, sendNewsletterEmail, type NewsletterEmailResult } from '../utils/email';
import { logger } from '../utils/logger';
import { normaliseAlerts, WATCHES_COLLECTION, WATCH_ALERT_KEYS, type WatchAlertKey } from '../utils/watches';

export const WATCH_ALERT_SENDS_COLLECTION = 'watch_alert_sends';
export const MAX_WATCH_ALERT_SENDS_PER_RUN = 100;

/** The one sender shape every caller (confirm mail, alerts, flush) shares. */
export type WatchAlertSend = (args: {
    to: string;
    subject: string;
    html: string;
    text: string;
    alertKey?: string;
}) => Promise<{ ok: boolean; reason?: string; error?: string }>;

const defaultSend: WatchAlertSend = async (args) => {
    const result: NewsletterEmailResult = await sendNewsletterEmail({
        to: args.to,
        subject: args.subject,
        html: args.html,
        text: args.text,
        tags: [
            { name: 'category', value: 'watch-alert' },
            { name: 'type', value: args.alertKey ?? 'reviews' },
        ],
    });
    return { ok: result.ok, reason: result.reason, error: result.error };
};

/** The slice of the driver the outbox needs, so a test can pass a fake. */
export interface WatchAlertsCollection {
    find(filter: Record<string, unknown>): { toArray(): Promise<Record<string, unknown>[]> };
    insertOne(doc: Record<string, unknown>): Promise<{ insertedId?: unknown }>;
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
    ): Promise<{ matchedCount?: number; modifiedCount?: number }>;
}

export interface WatchAlertsDb {
    collection(name: string): WatchAlertsCollection;
}

/** Unsubscribe signing secret: the newsletter chain, reused so one secret retires both. */
export function getWatchAlertSecret(): string {
    const secret = process.env.NEWSLETTER_UNSUB_SECRET ?? process.env.ADMIN_JWT_SECRET;
    if (!secret) {
        throw new Error('NEWSLETTER_UNSUB_SECRET or ADMIN_JWT_SECRET must be set');
    }
    return secret;
}

/** Signed per-type unsubscribe token: HMAC over `email|slug|<alertKey>` (newsletter pattern, generalised). */
export function createWatchUnsubToken(
    email: string,
    slug: string,
    secret: string,
    alertKey: WatchAlertKey = 'reviews',
): string {
    const normalized = email.trim().toLowerCase();
    return createHmac('sha256', secret).update(`${normalized}|${slug}|${alertKey}`).digest('hex');
}

export function verifyWatchUnsubToken(
    email: string,
    slug: string,
    token: string,
    secret: string,
    alertKey: WatchAlertKey = 'reviews',
): boolean {
    try {
        const expected = createWatchUnsubToken(email, slug, secret, alertKey);
        const a = Buffer.from(expected, 'hex');
        const b = Buffer.from(token, 'hex');
        if (a.length !== b.length) return false;
        return timingSafeEqual(a, b);
    } catch {
        return false;
    }
}

export interface QueueReviewApprovedArgs {
    slug: string;
    reviewId: string;
    moderatedAt: Date;
}

export interface QueueReviewApprovedDeps {
    now?: () => Date;
    send?: WatchAlertSend;
}

export interface QueueReviewApprovedResult {
    /** New pending rows inserted by this call (already-claimed duplicates excluded). */
    queued: number;
    sent: number;
    duplicates: number;
    /** Inserted rows left pending because this run hit the per-run cap. */
    skipped: number;
}

function isDuplicateKey(err: unknown): boolean {
    return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 11000;
}

async function attemptSend(
    db: WatchAlertsDb,
    row: Record<string, unknown>,
    send: WatchAlertSend,
    now: () => Date,
): Promise<boolean> {
    const slug = String(row.slug ?? '');
    const email = String(row.email ?? '');
    const alertKey: WatchAlertKey = (WATCH_ALERT_KEYS as readonly string[]).includes(String(row.alertKey ?? ''))
        ? (row.alertKey as WatchAlertKey)
        : 'reviews';
    try {
        const secret = getWatchAlertSecret();
        const token = createWatchUnsubToken(email, slug, secret, alertKey);
        const unsubscribeUrl = `${getSiteBase()}/api/sites/${encodeURIComponent(slug)}/watch-alerts/unsubscribe?email=${encodeURIComponent(email)}&type=${alertKey}&token=${token}`;
        const siteUrl = `${getSiteBase()}/sites/${encodeURIComponent(slug)}`;
        const subject =
            alertKey === 'score'
                ? `Score changed on ${slug}`
                : alertKey === 'verification'
                  ? `Verification changed on ${slug}`
                  : `A review was approved on ${slug}`;
        const headline =
            alertKey === 'score'
                ? `Score changed on ${slug}.`
                : alertKey === 'verification'
                  ? `Verification changed on ${slug}.`
                  : undefined;
        const introLine =
            alertKey === 'score'
                ? typeof row.previousScore === 'number' && typeof row.score === 'number'
                    ? `Its score changed from ${row.previousScore} to ${row.score} after a fresh scan.`
                    : 'Its score changed after a fresh scan.'
                : alertKey === 'verification'
                  ? `Its verification changed from ${String(row.fromState ?? '')} to ${String(row.toState ?? '')}.`
                  : undefined;
        const unsubscribeKind =
            alertKey === 'score'
                ? 'score alerts'
                : alertKey === 'verification'
                  ? 'verification alerts'
                  : 'review alerts';
        const result = await send({
            to: email,
            subject,
            html: buildWatchAlertHtml({
                siteSlug: slug,
                siteUrl,
                unsubscribeUrl,
                headline,
                introLine,
                unsubscribeKind,
            }),
            text: buildWatchAlertText({
                siteSlug: slug,
                siteUrl,
                unsubscribeUrl,
                headline,
                introLine,
                unsubscribeKind,
            }),
            alertKey,
        });
        if (!result.ok) {
            logger.warn('watch alert send not delivered; row stays pending', {
                job: 'send-watch-alerts',
                slug,
                reason: result.reason,
                error: result.error,
            });
            return false;
        }
        const sentAt = now();
        await db
            .collection(WATCH_ALERT_SENDS_COLLECTION)
            .updateOne({ _id: row._id }, { $set: { status: 'sent', sentAt } });
        return true;
    } catch (err) {
        logger.error('watch alert send failed; row stays pending', {
            job: 'send-watch-alerts',
            slug,
            error: err instanceof Error ? err.message : 'Unknown error',
        });
        return false;
    }
}

/**
 * Claim the review-approved fan-out for one slug: insert one pending outbox
 * row per eligible address. Insert-first: a duplicate (same event, same
 * address) is skipped by the unique fence, so a repeated call or a second
 * device can never double-send. This is the part moderation awaits (F3);
 * sending is `drainWatchAlertSends`, kicked off unawaited.
 */
async function claimWatchAlerts(
    db: WatchAlertsDb,
    args: { slug: string; alertKey: WatchAlertKey; eventId: string; detail?: Record<string, unknown> },
    deps: QueueReviewApprovedDeps = {},
): Promise<{ rows: Record<string, unknown>[]; queued: number; duplicates: number }> {
    const now = deps.now ?? (() => new Date());

    const watchRows = await db.collection(WATCHES_COLLECTION).find({ slug: args.slug }).toArray();
    const byEmail = new Map<string, string>();
    for (const row of watchRows) {
        const email = typeof row.email === 'string' ? row.email.trim().toLowerCase() : '';
        if (!email) continue;
        if (row.emailStatus !== 'confirmed') continue;
        const alerts = normaliseAlerts(row.alerts);
        if (!alerts || !alerts[args.alertKey]) continue;
        if (!byEmail.has(email)) byEmail.set(email, email);
    }

    const rows: Record<string, unknown>[] = [];
    let duplicates = 0;
    for (const email of byEmail.keys()) {
        try {
            const res = await db.collection(WATCH_ALERT_SENDS_COLLECTION).insertOne({
                slug: args.slug,
                alertKey: args.alertKey,
                eventId: args.eventId,
                email,
                status: 'pending',
                createdAt: now(),
                ...(args.detail ?? {}),
            });
            rows.push({ _id: res.insertedId, slug: args.slug, alertKey: args.alertKey, email, ...(args.detail ?? {}) });
        } catch (err) {
            if (isDuplicateKey(err)) {
                duplicates += 1;
                continue;
            }
            throw err;
        }
    }
    return { rows, queued: rows.length, duplicates };
}

export async function claimReviewApprovedAlerts(
    db: WatchAlertsDb,
    args: QueueReviewApprovedArgs,
    deps: QueueReviewApprovedDeps = {},
): Promise<{ rows: Record<string, unknown>[]; queued: number; duplicates: number }> {
    return claimWatchAlerts(
        db,
        {
            slug: args.slug,
            alertKey: 'reviews',
            eventId: `${args.reviewId}:${args.moderatedAt.toISOString()}`,
        },
        deps,
    );
}

/** Send claimed rows sequentially, capped per run; failures stay pending for the flush. */
export async function drainWatchAlertSends(
    db: WatchAlertsDb,
    rows: Record<string, unknown>[],
    deps: QueueReviewApprovedDeps = {},
): Promise<{ sent: number; attempted: number; skipped: number }> {
    const now = deps.now ?? (() => new Date());
    const send = deps.send ?? defaultSend;
    const batch = rows.slice(0, MAX_WATCH_ALERT_SENDS_PER_RUN);
    let sent = 0;
    for (const row of batch) {
        if (await attemptSend(db, row, send, now)) sent += 1;
    }
    return { sent, attempted: batch.length, skipped: rows.length - batch.length };
}

/** Claim then drain (the direct-call shape tests and flush-style callers use). */
export async function queueReviewApprovedAlerts(
    db: WatchAlertsDb,
    args: QueueReviewApprovedArgs,
    deps: QueueReviewApprovedDeps = {},
): Promise<QueueReviewApprovedResult> {
    const claim = await claimReviewApprovedAlerts(db, args, deps);
    const drained = await drainWatchAlertSends(db, claim.rows, deps);
    return { queued: claim.queued, sent: drained.sent, duplicates: claim.duplicates, skipped: drained.skipped };
}

export interface QueueScoreChangedArgs {
    slug: string;
    scanId: string;
    /** Score before this scan; undefined = first scan ever (baseline, never an alert). */
    previousScore?: number;
    score: number;
    scannedAt: Date;
}

/**
 * Score-change slice: claim+drain one `score` alert per eligible address, only when a
 * rescan actually moved the stored score. The caller (screener persist path) supplies
 * the previous score it read before the upsert; no previous row means no claim.
 */
export async function queueScoreChangedAlerts(
    db: WatchAlertsDb,
    args: QueueScoreChangedArgs,
    deps: QueueReviewApprovedDeps = {},
): Promise<QueueReviewApprovedResult> {
    if (args.previousScore === undefined || args.previousScore === args.score) {
        return { queued: 0, sent: 0, duplicates: 0, skipped: 0 };
    }
    const claim = await claimWatchAlerts(
        db,
        {
            slug: args.slug,
            alertKey: 'score',
            eventId: `score:${args.scanId}`,
            detail: { previousScore: args.previousScore, score: args.score },
        },
        deps,
    );
    const drained = await drainWatchAlertSends(db, claim.rows, deps);
    return { queued: claim.queued, sent: drained.sent, duplicates: claim.duplicates, skipped: drained.skipped };
}

export interface QueueVerificationStateArgs {
    slug: string;
    claimId: string;
    fromState: string;
    toState: string;
    at: Date;
}

/**
 * Verification-state slice: claim+drain one `verification` alert per eligible address,
 * only when a recheck actually flipped the derived badge state. The caller (recheck
 * runner) supplies before/after states it computed around its own stamp write.
 */
export async function queueVerificationStateAlerts(
    db: WatchAlertsDb,
    args: QueueVerificationStateArgs,
    deps: QueueReviewApprovedDeps = {},
): Promise<QueueReviewApprovedResult> {
    if (args.fromState === args.toState) {
        return { queued: 0, sent: 0, duplicates: 0, skipped: 0 };
    }
    const claim = await claimWatchAlerts(
        db,
        {
            slug: args.slug,
            alertKey: 'verification',
            eventId: `verification:${args.claimId}:${args.at.toISOString()}:${args.toState}`,
            detail: { fromState: args.fromState, toState: args.toState },
        },
        deps,
    );
    const drained = await drainWatchAlertSends(db, claim.rows, deps);
    return { queued: claim.queued, sent: drained.sent, duplicates: claim.duplicates, skipped: drained.skipped };
}

export interface FlushWatchAlertsDeps {
    now?: () => Date;
    send?: WatchAlertSend;
    limit?: number;
}

export interface FlushWatchAlertsResult {
    attempted: number;
    sent: number;
    skipped: number;
}

/** Drain pending outbox rows (the admin flush endpoint is the scheduler). */
export async function flushPendingWatchAlerts(
    db: WatchAlertsDb,
    deps: FlushWatchAlertsDeps = {},
): Promise<FlushWatchAlertsResult> {
    const now = deps.now ?? (() => new Date());
    const send = deps.send ?? defaultSend;
    const limit = Math.max(1, deps.limit ?? MAX_WATCH_ALERT_SENDS_PER_RUN);
    const pending = await db.collection(WATCH_ALERT_SENDS_COLLECTION).find({ status: 'pending' }).toArray();
    const batch = pending.slice(0, limit);
    let sent = 0;
    for (const row of batch) {
        if (await attemptSend(db, row, send, now)) sent += 1;
    }
    return { attempted: batch.length, sent, skipped: pending.length - batch.length };
}
