/**
 * Watches on a site profile: `GET /api/sites/:slug/watches` and `PUT` on the same path.
 *
 * The subject is the profile slug, the page's own key (`routes/sites.ts:67-78`). The caller is a
 * device key in the `X-Watch-Key` header: a random id the browser mints once
 * (`frontend/src/lib/watches.ts`). There is no account and no cookie; the key is a preference
 * holder, not a person, and the privacy policy names it (`/privacy-policy`).
 *
 * GET is public because the count is public: a profile prints how many devices watch it. Only when
 * a valid key is offered does the answer also carry that device's own `watching` and `alerts`, so
 * one visitor can never read another's choices.
 *
 * PUT is the only write. The unique (slug, deviceKey) index is the fence, not a prior read, so two
 * clicks that race cannot become two watchers. The count in every answer is read back from the
 * store after the write: a number computed from one request would disagree with the next GET.
 *
 * An outage is an answer: `503 { ok: false }` with no count, because `0` would read as a real,
 * unwatched site.
 */
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getApiBase, validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import { SITE_SCANS_COLLECTION } from '../utils/sites'
import {
    WATCHES_COLLECTION,
    countWatchers,
    createWatchConfirmToken,
    hashWatchConfirmToken,
    WATCH_CONFIRM_TTL_MS,
    ensureWatchUniqueness,
    isDuplicateWatchError,
    normaliseDeviceKey,
    normaliseWatchSlug,
    parseWatchInput,
    toWatchState,
    WATCH_ALERT_KEYS,
    type WatchAlertKey,
} from '../utils/watches'
import { sendNewsletterEmail } from '../utils/email'
import { ensureMakerIndexes } from '../utils/maker-handle'
import { mayMailInbox } from '../utils/maker-limits'
import { buildWatchConfirmHtml, buildWatchConfirmText } from '../templates/watch-alert'
import {
    flushPendingWatchAlerts,
    getWatchAlertSecret,
    verifyWatchUnsubToken,
    WATCH_ALERT_SENDS_COLLECTION,
    type WatchAlertSend,
    type WatchAlertsDb,
} from '../jobs/send-watch-alerts'
import { verifyAdminToken } from './admin'

/** The slice of the driver the routes need, so a test can pass a fake. */
export interface WatchesCollection {
    find(filter: Record<string, unknown>): { toArray(): Promise<Record<string, unknown>[]> }
    findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
    countDocuments?(filter: Record<string, unknown>): Promise<number>
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
        options?: { upsert?: boolean }
    ): Promise<{ matchedCount?: number; modifiedCount?: number; upsertedCount?: number }>
    deleteOne(filter: Record<string, unknown>): Promise<{ deletedCount?: number }>
    updateMany?(
        filter: Record<string, unknown>,
        update: Record<string, unknown>,
    ): Promise<{ matchedCount?: number; modifiedCount?: number }>
    createIndex?(keys: Record<string, 1 | -1>, options?: Record<string, unknown>): Promise<unknown>
}

export interface WatchesDb {
    collection(name: string): WatchesCollection
}

export interface WatchesDeps {
    /** Resolve the database per request; production connects lazily, a test hands over a fake. */
    db?: () => Promise<WatchesDb>
    /** The clock, so a test can assert the stored dates. */
    now?: () => Date
    /** Confirm-mail sender; production sends via Resend, a test captures. Never throws in production. */
    sendEmail?: WatchAlertSend
    /** The per-receiver cap; a test can refuse the mail without a counter store. */
    mayMailInbox?: (email: string) => Promise<boolean>
}

const defaultSendEmail: WatchAlertSend = async (args) => {
    const result = await sendNewsletterEmail({
        ...args,
        tags: [
            { name: 'category', value: 'watch-alert' },
            { name: 'type', value: 'confirm' },
        ],
    })
    return { ok: result.ok, reason: result.reason, error: result.error }
}

async function defaultDb(): Promise<WatchesDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as WatchesDb
}

/**
 * The fence is built once per database and the answer is cached only on success, so a transient
 * failure can be retried by the next watch. Its permanent home is the index list in
 * `utils/mongo.ts`; see the note beside `WATCH_UNIQUE_INDEX`.
 */
const fenceReady = new WeakMap<object, true>()

function watchFenceReady(db: WatchesDb): Promise<boolean> {
    const collection = db.collection(WATCHES_COLLECTION)
    if (fenceReady.get(db)) return Promise.resolve(true)
    return ensureWatchUniqueness(collection).then((ready) => {
        if (ready) fenceReady.set(db, true)
        return ready
    })
}

/** The count after a write, from the rows themselves rather than from this request's own change. */
async function readCount(db: WatchesDb, slug: string): Promise<number> {
    const collection = db.collection(WATCHES_COLLECTION)
    if (typeof collection.countDocuments === 'function') {
        return collection.countDocuments({ slug })
    }
    const rows = await collection.find({ slug }).toArray()
    return countWatchers(rows)
}

const WATCH_BODY_MAX_BYTES = 4 * 1024

export function createWatchesRouter(deps: WatchesDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb

    router.use('*', bodyLimit({ maxSize: WATCH_BODY_MAX_BYTES }))

    router.get('/sites/:slug/watches', async (c) => {
        const slug = normaliseWatchSlug(c.req.param('slug'))
        if (!slug) {
            return c.json({ ok: false, error: 'not_found' }, 404)
        }
        // An absent header is the public read. A present but malformed one is refused: silently
        // treating it as absent would hide a client bug and hand back "not watching" instead.
        const offeredKey = c.req.header('X-Watch-Key')
        let deviceKey: string | null = null
        if (offeredKey !== undefined && offeredKey.trim() !== '') {
            deviceKey = normaliseDeviceKey(offeredKey)
            if (!deviceKey) {
                return c.json({ ok: false, error: 'invalid_key' }, 400)
            }
        }

        try {
            const db = await resolveDb()
            const collection = db.collection(WATCHES_COLLECTION)
            const count = await readCount(db, slug)
            if (!deviceKey) {
                return c.json({ ok: true, count })
            }
            const row = await collection.findOne({ slug, deviceKey })
            const state = toWatchState(row)
            const body: Record<string, unknown> = { ok: true, count, watching: state.watching, alerts: state.alerts }
            // Confirmation state only — the address itself never leaves the server.
            if (state.alertEmailState !== undefined) {
                body.alertEmailConfirmed = state.alertEmailConfirmed
                body.alertEmailState = state.alertEmailState
            }
            return c.json(body)
        } catch (err) {
            apiLogger.error('Public watchers error', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            // No `count`: an outage must not be readable as "nobody watches this".
            return c.json({ ok: false }, 503)
        }
    })

    router.put('/sites/:slug/watches', async (c) => {
        // The key is checked before the slug and before any database work: a caller without one
        // cannot write, and nothing reaches Mongo on their behalf.
        const deviceKey = normaliseDeviceKey(c.req.header('X-Watch-Key'))
        if (!deviceKey) {
            return c.json({ ok: false, error: 'invalid_key' }, 400)
        }

        const slug = normaliseWatchSlug(c.req.param('slug'))
        if (!slug) {
            return c.json({ ok: false, error: 'not_found' }, 404)
        }

        let payload: unknown
        try {
            payload = await c.req.json()
        } catch {
            return c.json({ ok: false, error: 'invalid_request' }, 400)
        }
        const input = parseWatchInput(payload)
        if (!input.ok) {
            return c.json({ ok: false, error: 'invalid_request', reason: input.reason }, 400)
        }

        try {
            const db = await resolveDb()
            if (input.watching) {
                const site = await db.collection(SITE_SCANS_COLLECTION).findOne({ host: slug })
                if (!site) {
                    return c.json({ ok: false, error: 'not_found' }, 404)
                }
                // A saved watch that cannot be counted is not saved: fail closed when the fence is
                // missing, because two racing clicks would otherwise become two watchers.
                if (!(await watchFenceReady(db))) {
                    apiLogger.error('Watch refused: the unique fence is missing', { slug })
                    return c.json({ ok: false, error: 'watches_unavailable' }, 503)
                }
            }

            const collection = db.collection(WATCHES_COLLECTION)
            const at = (deps.now ?? (() => new Date()))()

            // Double opt-in: a new or changed email resets to pending with a fresh confirm
            // token; the same address keeps its state; clearing removes the address. Absent
            // (older clients) leaves the stored email untouched.
            let confirmTokenToSend: string | null = null
            let confirmEmailToSend: string | null = null
            const emailSet: Record<string, unknown> = {}
            const emailUnset: Record<string, unknown> = {}
            if (input.watching && input.email !== undefined) {
                if (input.email === null) {
                    emailUnset.email = 1
                    emailUnset.emailStatus = 1
                    emailUnset.emailConfirmTokenHash = 1
                    emailUnset.emailConfirmExpiresAt = 1
                } else {
                    const existing = await collection.findOne({ slug, deviceKey })
                    const existingEmail = typeof existing?.email === 'string' ? existing.email : null
                    const existingConfirmed = existing?.emailStatus === 'confirmed'
                    const existingExpiry = existing?.emailConfirmExpiresAt instanceof Date
                        ? existing.emailConfirmExpiresAt
                        : null
                    const tokenStillValid =
                        typeof existing?.emailConfirmTokenHash === 'string' &&
                        existingExpiry !== null &&
                        existingExpiry.valueOf() > at.valueOf()
                    // Mint a fresh token only when the address is new/changed, or the stored
                    // one is missing/expired — a confirmed same address is never re-pended.
                    if (existingEmail !== input.email || (!existingConfirmed && !tokenStillValid)) {
                        confirmTokenToSend = createWatchConfirmToken()
                        confirmEmailToSend = input.email
                        emailSet.email = input.email
                        emailSet.emailStatus = 'pending'
                        emailSet.emailConfirmTokenHash = hashWatchConfirmToken(confirmTokenToSend)
                        emailSet.emailConfirmExpiresAt = new Date(at.valueOf() + WATCH_CONFIRM_TTL_MS)
                    }
                }
            }

            if (input.watching) {
                const baseSet: Record<string, unknown> = { alerts: input.alerts, updatedAt: at, ...emailSet }
                try {
                    await collection.updateOne(
                        { slug, deviceKey },
                        {
                            $set: baseSet,
                            ...(Object.keys(emailUnset).length > 0 ? { $unset: emailUnset } : {}),
                            $setOnInsert: { createdAt: at },
                        },
                        { upsert: true }
                    )
                } catch (err) {
                    // Two racing first writes: one owns the row now, so this is a plain update.
                    if (!isDuplicateWatchError(err)) throw err
                    await collection.updateOne(
                        { slug, deviceKey },
                        {
                            $set: baseSet,
                            ...(Object.keys(emailUnset).length > 0 ? { $unset: emailUnset } : {}),
                        }
                    )
                }
            } else {
                // Unwatch is idempotent: a row that is already gone is the state the caller asked
                // for, not an error.
                await collection.deleteOne({ slug, deviceKey })
            }

            // Best-effort confirm mail after the write lands: a failed send never fails the
            // save (the visitor can re-submit the same address to ask again).
            if (confirmTokenToSend && confirmEmailToSend) {
                // The visitor cannot spend another inbox's confirmation allowance.
                let allowed = false
                try {
                    allowed = deps.mayMailInbox
                        ? await deps.mayMailInbox(confirmEmailToSend)
                        : (await ensureMakerIndexes(db)) && (await mayMailInbox(db, 'watch', confirmEmailToSend))
                } catch {
                    // The saved watch still stands when the counter cannot answer.
                }
                if (allowed) {
                    try {
                        const confirmUrl = `${getApiBase()}/api/sites/${encodeURIComponent(slug)}/watch-alerts/confirm?token=${encodeURIComponent(confirmTokenToSend)}`
                        const send = deps.sendEmail ?? defaultSendEmail
                        await send({
                            to: confirmEmailToSend,
                            subject: 'Confirm your WhyKnot watch alert email',
                            html: buildWatchConfirmHtml({ email: confirmEmailToSend, confirmUrl }),
                            text: buildWatchConfirmText({ email: confirmEmailToSend, confirmUrl }),
                        })
                    } catch (err) {
                        apiLogger.warn('Watch alert confirm mail failed', {
                            error: err instanceof Error ? err.message : 'Unknown error',
                            slug,
                        })
                    }
                }
            }

            const count = await readCount(db, slug)
            const body: Record<string, unknown> = {
                ok: true,
                count,
                watching: input.watching,
                alerts: input.alerts,
            }
            if (input.watching && (input.email !== undefined || confirmEmailToSend)) {
                const finalRow = await collection.findOne({ slug, deviceKey })
                const finalState = toWatchState(finalRow)
                if (finalState.alertEmailState !== undefined) {
                    body.alertEmailConfirmed = finalState.alertEmailConfirmed
                    body.alertEmailState = finalState.alertEmailState
                }
            }
            return c.json(body)
        } catch (err) {
            apiLogger.error('Watch write failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ ok: false }, 503)
        }
    })

    // Double opt-in confirm: the token in the confirm mail is the credential; only its
    // SHA-256 hash is stored, it expires after 48h, and it is cleared on use (F2).
    router.get('/sites/:slug/watch-alerts/confirm', async (c) => {
        const slug = (c.req.param('slug') ?? '').trim()
        const token = (c.req.query('token') ?? '').trim()
        if (!token) {
            return c.json({ error: 'missing_token' }, 400)
        }
        try {
            const db = await resolveDb()
            const collection = db.collection(WATCHES_COLLECTION)
            const tokenHash = hashWatchConfirmToken(token)
            const existing = await collection.findOne({ slug, emailConfirmTokenHash: tokenHash })
            if (!existing) {
                return c.json({ error: 'invalid_token' }, 404)
            }
            const now = (deps.now ?? (() => new Date()))()
            const expires = existing.emailConfirmExpiresAt instanceof Date ? existing.emailConfirmExpiresAt : null
            if (!expires || expires.valueOf() <= now.valueOf()) {
                return c.json({ error: 'confirm_expired' }, 400)
            }
            await collection.updateOne(
                { slug, emailConfirmTokenHash: tokenHash },
                {
                    $set: { emailStatus: 'confirmed' },
                    $unset: { emailConfirmTokenHash: 1, emailConfirmExpiresAt: 1 },
                },
            )
            return c.json({ ok: true })
        } catch (err) {
            apiLogger.error('Watch alert confirm error', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    // Signed per-type unsubscribe: flips only the requested pref (default reviews, so
    // links sent before per-type tokens existed keep working), on every row for this
    // email+slug. A row loses its address only when no other alert remains on, and only
    // this type's queued rows go, so the other requested alerts can still arrive.
    // No login — the HMAC token (signed over that type) is the credential; a token
    // minted for another type does not verify here.
    router.get('/sites/:slug/watch-alerts/unsubscribe', async (c) => {
        const slug = (c.req.param('slug') ?? '').trim()
        const token = (c.req.query('token') ?? '').trim()
        if (!token) {
            return c.json({ error: 'missing_token' }, 400)
        }
        const email = (c.req.query('email') ?? '').trim().toLowerCase()
        if (!email) {
            return c.json({ error: 'missing_email' }, 400)
        }
        const typeParam = (c.req.query('type') ?? '').trim()
        const alertKey: WatchAlertKey = (WATCH_ALERT_KEYS as readonly string[]).includes(typeParam)
            ? (typeParam as WatchAlertKey)
            : 'reviews'
        try {
            const secret = getWatchAlertSecret()
            if (!verifyWatchUnsubToken(email, slug, token, secret, alertKey)) {
                return c.json({ error: 'invalid_token' }, 404)
            }
            const db = await resolveDb()
            const collection = db.collection(WATCHES_COLLECTION)
            const watches = await collection.find({ slug, email }).toArray()
            for (const watch of watches) {
                const alerts = toWatchState(watch).alerts
                const anotherAlertOn = WATCH_ALERT_KEYS.some((key) => key !== alertKey && alerts[key])
                await collection.updateOne(
                    { slug, email, deviceKey: watch.deviceKey },
                    {
                        $set: { [`alerts.${alertKey}`]: false },
                        ...(!anotherAlertOn
                            ? { $unset: { email: 1, emailStatus: 1, emailConfirmTokenHash: 1, emailConfirmExpiresAt: 1 } }
                            : {}),
                    },
                )
            }
            const outbox = db.collection(WATCH_ALERT_SENDS_COLLECTION)
            const queued = await outbox.find({ slug, email, alertKey }).toArray()
            for (const row of queued) {
                await outbox.deleteOne({ _id: row._id })
            }
            return c.json({ ok: true })
        } catch (err) {
            apiLogger.error('Watch alert unsubscribe error', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    // The house scheduler: drain outbox rows left pending (mail off, provider down, cap).
    router.post('/admin/watch-alerts/flush', verifyAdminToken, async (c) => {
        try {
            const db = await resolveDb()
            const result = await flushPendingWatchAlerts(db as unknown as WatchAlertsDb, {
                send: deps.sendEmail,
            })
            return c.json({ ok: true, attempted: result.attempted, sent: result.sent, skipped: result.skipped })
        } catch (err) {
            apiLogger.error('Watch alert flush failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    return router
}

export default createWatchesRouter()
