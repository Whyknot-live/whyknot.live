/**
 * Watch-alert delivery (GOAL-10 slice A): review-approved emails via an
 * insert-first outbox. One event type (`reviews`) × one channel (email),
 * per Jay's 11 Dec ruling: email, double opt-in, deduped, signed unsubscribe.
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
import { createHmac, timingSafeEqual } from 'node:crypto'
import { buildWatchAlertHtml, buildWatchAlertText } from '../templates/watch-alert'
import { getSiteBase, sendNewsletterEmail, type NewsletterEmailResult } from '../utils/email'
import { logger } from '../utils/logger'
import { normaliseAlerts, WATCHES_COLLECTION } from '../utils/watches'

export const WATCH_ALERT_SENDS_COLLECTION = 'watch_alert_sends'
export const MAX_WATCH_ALERT_SENDS_PER_RUN = 100

/** The one sender shape every caller (confirm mail, alerts, flush) shares. */
export type WatchAlertSend = (args: {
    to: string
    subject: string
    html: string
    text: string
}) => Promise<{ ok: boolean; reason?: string; error?: string }>

const defaultSend: WatchAlertSend = async (args) => {
    const result: NewsletterEmailResult = await sendNewsletterEmail({
        ...args,
        tags: [
            { name: 'category', value: 'watch-alert' },
            { name: 'type', value: 'reviews' },
        ],
    })
    return { ok: result.ok, reason: result.reason, error: result.error }
}

/** The slice of the driver the outbox needs, so a test can pass a fake. */
export interface WatchAlertsCollection {
    find(filter: Record<string, unknown>): { toArray(): Promise<Record<string, unknown>[]> }
    insertOne(doc: Record<string, unknown>): Promise<{ insertedId?: unknown }>
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
    ): Promise<{ matchedCount?: number; modifiedCount?: number }>
}

export interface WatchAlertsDb {
    collection(name: string): WatchAlertsCollection
}

/** Unsubscribe signing secret: the newsletter chain, reused so one secret retires both. */
export function getWatchAlertSecret(): string {
    const secret = process.env.NEWSLETTER_UNSUB_SECRET ?? process.env.ADMIN_JWT_SECRET
    if (!secret) {
        throw new Error('NEWSLETTER_UNSUB_SECRET or ADMIN_JWT_SECRET must be set')
    }
    return secret
}

/** Signed per-type unsubscribe token: HMAC over `email|slug|reviews` (newsletter pattern, generalised). */
export function createWatchUnsubToken(email: string, slug: string, secret: string): string {
    const normalized = email.trim().toLowerCase()
    return createHmac('sha256', secret).update(`${normalized}|${slug}|reviews`).digest('hex')
}

export function verifyWatchUnsubToken(email: string, slug: string, token: string, secret: string): boolean {
    try {
        const expected = createWatchUnsubToken(email, slug, secret)
        const a = Buffer.from(expected, 'hex')
        const b = Buffer.from(token, 'hex')
        if (a.length !== b.length) return false
        return timingSafeEqual(a, b)
    } catch {
        return false
    }
}

export interface QueueReviewApprovedArgs {
    slug: string
    reviewId: string
    moderatedAt: Date
}

export interface QueueReviewApprovedDeps {
    now?: () => Date
    send?: WatchAlertSend
}

export interface QueueReviewApprovedResult {
    /** New pending rows inserted by this call (already-claimed duplicates excluded). */
    queued: number
    sent: number
    duplicates: number
    /** Inserted rows left pending because this run hit the per-run cap. */
    skipped: number
}

function isDuplicateKey(err: unknown): boolean {
    return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 11000
}

async function attemptSend(
    db: WatchAlertsDb,
    row: Record<string, unknown>,
    send: WatchAlertSend,
    now: () => Date,
): Promise<boolean> {
    const slug = String(row.slug ?? '')
    const email = String(row.email ?? '')
    try {
        const secret = getWatchAlertSecret()
        const token = createWatchUnsubToken(email, slug, secret)
        const unsubscribeUrl = `${getSiteBase()}/api/sites/${encodeURIComponent(slug)}/watch-alerts/unsubscribe?email=${encodeURIComponent(email)}&token=${token}`
        const siteUrl = `${getSiteBase()}/sites/${encodeURIComponent(slug)}`
        const result = await send({
            to: email,
            subject: `A review was approved on ${slug}`,
            html: buildWatchAlertHtml({ siteSlug: slug, siteUrl, unsubscribeUrl }),
            text: buildWatchAlertText({ siteSlug: slug, siteUrl, unsubscribeUrl }),
        })
        if (!result.ok) {
            logger.warn('watch alert send not delivered; row stays pending', {
                job: 'send-watch-alerts',
                slug,
                reason: result.reason,
                error: result.error,
            })
            return false
        }
        const sentAt = now()
        await db.collection(WATCH_ALERT_SENDS_COLLECTION).updateOne(
            { _id: row._id },
            { $set: { status: 'sent', sentAt } },
        )
        return true
    } catch (err) {
        logger.error('watch alert send failed; row stays pending', {
            job: 'send-watch-alerts',
            slug,
            error: err instanceof Error ? err.message : 'Unknown error',
        })
        return false
    }
}

/**
 * Claim the review-approved fan-out for one slug: insert one pending outbox
 * row per eligible address. Insert-first: a duplicate (same event, same
 * address) is skipped by the unique fence, so a repeated call or a second
 * device can never double-send. This is the part moderation awaits (F3);
 * sending is `drainWatchAlertSends`, kicked off unawaited.
 */
export async function claimReviewApprovedAlerts(
    db: WatchAlertsDb,
    args: QueueReviewApprovedArgs,
    deps: QueueReviewApprovedDeps = {},
): Promise<{ rows: Record<string, unknown>[]; queued: number; duplicates: number }> {
    const now = deps.now ?? (() => new Date())
    const eventId = `${args.reviewId}:${args.moderatedAt.toISOString()}`

    const watchRows = await db.collection(WATCHES_COLLECTION).find({ slug: args.slug }).toArray()
    const byEmail = new Map<string, string>()
    for (const row of watchRows) {
        const email = typeof row.email === 'string' ? row.email.trim().toLowerCase() : ''
        if (!email) continue
        if (row.emailStatus !== 'confirmed') continue
        const alerts = normaliseAlerts(row.alerts)
        if (!alerts || !alerts.reviews) continue
        if (!byEmail.has(email)) byEmail.set(email, email)
    }

    const rows: Record<string, unknown>[] = []
    let duplicates = 0
    for (const email of byEmail.keys()) {
        try {
            const res = await db.collection(WATCH_ALERT_SENDS_COLLECTION).insertOne({
                slug: args.slug,
                alertKey: 'reviews',
                eventId,
                email,
                status: 'pending',
                createdAt: now(),
            })
            rows.push({ _id: res.insertedId, slug: args.slug, email })
        } catch (err) {
            if (isDuplicateKey(err)) {
                duplicates += 1
                continue
            }
            throw err
        }
    }
    return { rows, queued: rows.length, duplicates }
}

/** Send claimed rows sequentially, capped per run; failures stay pending for the flush. */
export async function drainWatchAlertSends(
    db: WatchAlertsDb,
    rows: Record<string, unknown>[],
    deps: QueueReviewApprovedDeps = {},
): Promise<{ sent: number; attempted: number; skipped: number }> {
    const now = deps.now ?? (() => new Date())
    const send = deps.send ?? defaultSend
    const batch = rows.slice(0, MAX_WATCH_ALERT_SENDS_PER_RUN)
    let sent = 0
    for (const row of batch) {
        if (await attemptSend(db, row, send, now)) sent += 1
    }
    return { sent, attempted: batch.length, skipped: rows.length - batch.length }
}

/** Claim then drain (the direct-call shape tests and flush-style callers use). */
export async function queueReviewApprovedAlerts(
    db: WatchAlertsDb,
    args: QueueReviewApprovedArgs,
    deps: QueueReviewApprovedDeps = {},
): Promise<QueueReviewApprovedResult> {
    const claim = await claimReviewApprovedAlerts(db, args, deps)
    const drained = await drainWatchAlertSends(db, claim.rows, deps)
    return { queued: claim.queued, sent: drained.sent, duplicates: claim.duplicates, skipped: drained.skipped }
}

export interface FlushWatchAlertsDeps {
    now?: () => Date
    send?: WatchAlertSend
    limit?: number
}

export interface FlushWatchAlertsResult {
    attempted: number
    sent: number
    skipped: number
}

/** Drain pending outbox rows (the admin flush endpoint is the scheduler). */
export async function flushPendingWatchAlerts(
    db: WatchAlertsDb,
    deps: FlushWatchAlertsDeps = {},
): Promise<FlushWatchAlertsResult> {
    const now = deps.now ?? (() => new Date())
    const send = deps.send ?? defaultSend
    const limit = Math.max(1, deps.limit ?? MAX_WATCH_ALERT_SENDS_PER_RUN)
    const pending = await db.collection(WATCH_ALERT_SENDS_COLLECTION).find({ status: 'pending' }).toArray()
    const batch = pending.slice(0, limit)
    let sent = 0
    for (const row of batch) {
        if (await attemptSend(db, row, send, now)) sent += 1
    }
    return { attempted: batch.length, sent, skipped: pending.length - batch.length }
}
