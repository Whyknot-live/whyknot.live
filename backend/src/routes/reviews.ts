/**
 * Reviews on a site profile: `GET /api/sites/:slug/reviews` and `POST` on the same path.
 *
 * The site is named by its slug, which is the profile page's own key (`routes/sites.ts:70-78`), so
 * a review is about exactly the page it appears on.
 *
 * Writing needs a maker session:
 * the token minted at submit (`utils/maker-session.ts`), the same credential that already backs a
 * launch (`routes/votes.ts:3-11`). There is no separate sign-in. The token proves WHO is writing;
 * it says nothing about which site may be reviewed, because a person reviewing a site they do not
 * own is the ordinary case.
 *
 * One review per (site, author). A second POST from the same handle EDITS the first, and the edit
 * goes back to `pending` like a first version: reviews are an editor-checked queue (Jay's pick,
 * 5 Dec 2026), so every set of words a reader can see has been approved. The unique index is the
 * fence, not a prior read, so two racing submits cannot both insert.
 *
 * `GET` publishes only `approved` rows - the count and the average are computed from exactly the
 * rows a reader can see - and rows written before the queue existed carry no `status` and publish
 * as before (`reviewStatusOf` in `utils/reviews.ts`).
 *
 * The average and the count are computed from the rows on every answer. Neither is stored, so
 * neither can drift from the reviews a reader can see, and a site nobody reviewed answers with no
 * average at all rather than `0.0`.
 *
 * A store outage is an answer: `503 { ok: false }` with no numbers, because zeros would read as a
 * real, empty site.
 */
import { Hono } from 'hono'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import { verifyMakerAuthSession } from '../utils/maker-session'
import { isSessionCurrent, ownRowFilter } from '../utils/maker-handle'
import { extractBearerToken, makerSessionSecret } from './submit'
import { ObjectId } from 'mongodb'
import { claimBadgeState } from './claim'
import { isApprovedClaim, voterKey } from '../utils/votes'
import { bareSiteHost, replyTargetHost, type EditorialSiteRegistry } from '../utils/editorial-sites'
import {
    MAX_REVIEWS,
    REVIEW_HELPFUL_COLLECTION,
    REVIEW_REPLIES_COLLECTION,
    REVIEWS_COLLECTION,
    attachReplies,
    buildHelpfulVoteDocument,
    buildMakerReplyDocument,
    buildReviewDocument,
    ensureReviewHelpfulUniqueness,
    ensureReviewReplyUniqueness,
    ensureReviewUniqueness,
    helpfulCountOf,
    isDuplicateReviewError,
    isPublishedReview,
    parseMakerReplyInput,
    parseReviewInput,
    reviewAuthorKey,
    summariseReviews,
    toPublicReview,
} from '../utils/reviews'

/** The slice of the driver the routes need, so a test can pass a fake. */
export interface ReviewsCollection {
    find(filter: Record<string, unknown>): {
        sort(order: Record<string, 1 | -1>): { toArray(): Promise<Record<string, unknown>[]> }
    }
    findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
    insertOne(doc: Record<string, unknown>): Promise<unknown>
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>
    ): Promise<{ matchedCount?: number; modifiedCount?: number }>
    deleteOne(filter: Record<string, unknown>): Promise<unknown>
    createIndex?(keys: Record<string, 1 | -1>, options?: Record<string, unknown>): Promise<unknown>
}

export interface ReviewsDb {
    collection(name: string): ReviewsCollection
}

export interface ReviewsDeps {
    /** Resolve the database per request; production connects lazily, a test hands over a fake. */
    db?: () => Promise<ReviewsDb>
    /** The maker session key; a test signs its own tokens with a fixed secret. */
    secret?: () => string
    /** The clock, so a test can assert the stored dates. */
    now?: () => Date
    /**
     * Editorial slug -> entry registry override for tests. Production defaults
     * to the frontend's checked-in `sites.json` (`utils/editorial-sites.ts`),
     * the same collection the site pages are built from.
     */
    editorialSites?: EditorialSiteRegistry
}

async function defaultDb(): Promise<ReviewsDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as ReviewsDb
}

function defaultSecret(): string {
    return makerSessionSecret(validateEnv())
}

/**
 * The fence is built once per database and the answer is cached only on success, so a transient
 * failure can be retried by the next review. Its permanent home is the index list in
 * `utils/mongo.ts`; see the note beside `REVIEW_UNIQUE_INDEX` in `utils/reviews.ts`.
 */
const fenceReady = new WeakMap<object, true>()

function reviewFenceReady(db: ReviewsDb): Promise<boolean> {
    const collection = db.collection(REVIEWS_COLLECTION)
    if (fenceReady.get(db)) return Promise.resolve(true)
    return ensureReviewUniqueness(collection).then((ready) => {
        if (ready) fenceReady.set(db, true)
        return ready
    })
}

const replyFenceReady = new WeakMap<object, true>()

function replyFenceOk(db: ReviewsDb): Promise<boolean> {
    const collection = db.collection(REVIEW_REPLIES_COLLECTION)
    if (replyFenceReady.get(db)) return Promise.resolve(true)
    return ensureReviewReplyUniqueness(collection).then((ready) => {
        if (ready) replyFenceReady.set(db, true)
        return ready
    })
}

const helpfulFenceReady = new WeakMap<object, true>()

function helpfulFenceOk(db: ReviewsDb): Promise<boolean> {
    const collection = db.collection(REVIEW_HELPFUL_COLLECTION)
    if (helpfulFenceReady.get(db)) return Promise.resolve(true)
    return ensureReviewHelpfulUniqueness(collection).then((ready) => {
        if (ready) helpfulFenceReady.set(db, true)
        return ready
    })
}

const REVIEW_ID_RE = /^[0-9a-f]{24}$/i

/**
 * The verified-owner gate for a maker reply (decider ruling, 12 Dec 2026), on
 * EXISTING auth only — no new account surface:
 *
 * - the maker session (`utils/maker-session.ts`) proves WHO is writing; alone
 *   it proves nothing about ownership, so it is never sufficient here;
 * - an editor-approved domain claim (`routes/claim.ts`) proves control of a
 *   domain: `status: 'approved'` with `reviewedAt` present (the claim status
 *   also named `'verified'` — token passed, awaiting an editor — is NOT an
 *   approval), and `claimBadgeState` freshly derived now reads `'verified'`
 *   (last pass inside 90 days, no failing latest check). A token pass is the
 *   usual path to approval, not a conjunct re-checked here. `stale`/
 *   `expired`/`failed` never pass.
 *   The claim's `ownerEmail` is collected at claim start but no mailbox proof
 *   is read here — domain control is the existing verified state, and it is
 *   stronger than the email the spec line names.
 * - the claim must be THIS maker's (session handle, case-insensitive, the
 *   `utils/votes.ts` approved-claim rule) for THIS site (claim domain vs the
 *   review slug's target host — `utils/editorial-sites.ts` `replyTargetHost`:
 *   the canonical URL host for an editorial entry-id slug, resolved from the
 *   frontend's checked-in `sites.json`; the slug itself as host for a scanned
 *   profile — `utils/sites.ts` `siteSlugFromHost`; a leading `www.` is the
 *   same host, the `claim-merge` rule). An editorial entry with no resolvable
 *   host, and any slug with no entry and no matching claim, fails closed.
 *
 * A claim row with no derivable approval instant never passes: `claimBadgeState`
 * falls back to `'verified'` for pass-less rows, and `verifiedClaimRow`
 * refuses them for exactly that reason, so `reviewedAt` is required here too.
 */

function validClaimTime(value: unknown): boolean {
    if (value instanceof Date) return !Number.isNaN(value.valueOf())
    if (typeof value === 'string' || typeof value === 'number') return !Number.isNaN(new Date(value).valueOf())
    return false
}

export function isVerifiedMakerReplyClaim(
    row: Record<string, unknown> | null | undefined,
    input: { makerHandleKey: string; slug: string; now: Date; editorialSites?: EditorialSiteRegistry },
): boolean {
    if (!row || row.status !== 'approved') return false
    if (!validClaimTime(row.reviewedAt)) return false
    const badge = claimBadgeState(row as unknown as Parameters<typeof claimBadgeState>[0], input.now)
    if (badge !== 'verified') return false
    if (typeof row.makerHandle !== 'string') return false
    if (reviewAuthorKey(row.makerHandle) !== input.makerHandleKey) return false
    const domain = bareSiteHost(row.domain)
    return domain.length > 0 && domain === replyTargetHost(input.slug, input.editorialSites)
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Every row for one site, newest first. A profile's reviews are tens, not millions, so the whole
 * set is read once: the average must count every review, while the page shows only the newest
 * `MAX_REVIEWS`. When a site's set stops being small, this becomes a `$group` for the summary and a
 * second, limited read for the list - the wire shape would not change.
 */
function readSiteReviews(collection: ReviewsCollection, slug: string) {
    return collection
        .find({ slug })
        .sort({ createdAt: -1 })
        .toArray()
}

/** The published cards a reader may see, newest first, capped — the one list both GET and POST serve. */
function publishedReviews(
    rows: Awaited<ReturnType<typeof readSiteReviews>>,
    replyRows: readonly Record<string, unknown>[] = [],
) {
    const reviews = rows
        .map((row) => toPublicReview(row))
        .filter((review): review is NonNullable<typeof review> => review !== null)
        .slice(0, MAX_REVIEWS)
    return attachReplies(reviews, replyRows)
}

export function createReviewsRouter(deps: ReviewsDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const resolveSecret = deps.secret ?? defaultSecret
    const now = deps.now ?? (() => new Date())

    router.get('/sites/:slug/reviews', async (c) => {
        const slug = (c.req.param('slug') ?? '').trim()
        if (!slug) {
            return c.json({ ok: false }, 404)
        }
        try {
            const db = await resolveDb()
            const rows = await readSiteReviews(db.collection(REVIEWS_COLLECTION), slug)
            // Published maker replies ride on their card; pending ones never leave the store.
            const replyRows = await db
                .collection(REVIEW_REPLIES_COLLECTION)
                .find({ slug })
                .sort({ createdAt: -1 })
                .toArray()
            const summary = summariseReviews(rows)
            const reviews = publishedReviews(rows, replyRows)
            return c.json({ ok: true, average: summary.average, count: summary.count, reviews })
        } catch (err) {
            apiLogger.error('Public reviews error', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            // No `average`, no `count`, no `reviews`: a caller must not be able to read an outage
            // as an empty site.
            return c.json({ ok: false }, 503)
        }
    })

    router.post('/sites/:slug/reviews', async (c) => {
        // Authenticate BEFORE the slug check and before any database work: an unauthenticated
        // caller (or a listing edit token from POST /api/submit) gets a 401 without reaching Mongo.
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerAuthSession(token, resolveSecret()) : null
        if (!token || !session) {
            apiLogger.warn('Review without a valid authenticated maker session', { slug: c.req.param('slug') })
            return c.json({ ok: false, error: 'unauthorized' }, 401)
        }

        const authorHandle = reviewAuthorKey(session.makerHandle)
        if (!authorHandle) {
            return c.json({ ok: false, error: 'invalid_request' }, 400)
        }

        const slug = (c.req.param('slug') ?? '').trim()
        if (!slug) {
            return c.json({ ok: false, error: 'not_found' }, 404)
        }

        let payload: unknown
        try {
            payload = await c.req.json()
        } catch {
            return c.json({ ok: false, error: 'invalid_request' }, 400)
        }
        const input = parseReviewInput(payload)
        if (!input.ok) {
            return c.json({ ok: false, error: 'invalid_request', reason: input.reason }, 400)
        }

        try {
            const db = await resolveDb()
            if (!(await isSessionCurrent(db, session))) {
                return c.json({ ok: false, error: 'unauthorized' }, 401)
            }
            // Fail closed when the fence cannot be built: without it two racing submits can both
            // insert, and the profile would show two reviews from one person.
            if (!(await reviewFenceReady(db))) {
                apiLogger.error('Review refused: the unique fence is missing', { slug })
                return c.json({ ok: false, error: 'reviews_unavailable' }, 503)
            }

            const collection = db.collection(REVIEWS_COLLECTION)
            const existing = await collection.findOne({ slug, authorHandle })
            const createdAt = existing && existing.createdAt instanceof Date ? existing.createdAt : null
            const doc = buildReviewDocument({
                slug,
                authorHandle: session.makerHandle,
                rating: input.rating,
                body: input.body,
                now: now(),
                createdAt,
            })
            if (!doc) {
                return c.json({ ok: false, error: 'invalid_request' }, 400)
            }

            let created = false
            if (!existing) {
                try {
                    await collection.insertOne({
                        ...doc,
                        authorMakerId: session.makerId,
                        authorName: session.makerHandle,
                        updatedAt: null,
                    })
                    created = true
                } catch (err) {
                    // Two racing first-writes: one of them owns the row now, so this one is the
                    // edit. Any other error is a real failure and goes to the outer catch.
                    if (!isDuplicateReviewError(err)) throw err
                }
            }

            if (!created) {
                // The edit path, and the loser of a race. `updatedAt` marks the correction; the
                // original `createdAt` is kept so the card still shows when it was first written.
                const edited = await collection.updateOne(
                    { slug, authorHandle, ...(await ownRowFilter(db, session)) },
                    {
                        $set: {
                            rating: doc.rating,
                            body: doc.body,
                            authorMakerId: session.makerId,
                            authorName: session.makerHandle,
                            updatedAt: doc.updatedAt ?? doc.createdAt,
                            // An edit re-enters the queue: approved words swapped for new ones
                            // would be text no editor has read (Jay's pick, 5 Dec 2026).
                            status: 'pending',
                        },
                    }
                )
                // A previous owner of this handle wrote it: it is not this account's to change.
                if (edited.matchedCount === 0) return c.json({ ok: false, error: 'forbidden' }, 403)
            }

            // Read the site's set back for the true numbers: the answer a reader sees must be the
            // same arithmetic the next GET will do, not a count guessed from this one write.
            const rows = await readSiteReviews(collection, slug)
            // Published maker replies ride on their card, exactly as GET reads them
            // (must-fix 1): without this read the POST answer repainted cards bare.
            const replyRows = await db
                .collection(REVIEW_REPLIES_COLLECTION)
                .find({ slug })
                .sort({ createdAt: -1 })
                .toArray()
            const summary = summariseReviews(rows)
            return c.json({
                ok: true,
                created,
                // The author is told where their words are, so the page can say it: an editor
                // reads it before it appears. It is not public until then, so `review` is null
                // for a pending row rather than a card the profile does not show.
                status: 'pending',
                average: summary.average,
                count: summary.count,
                // The published list rides along in the GET shape (FSA-04b): the page paints
                // this answer as-is, so omitting it cleared every card until reload. The
                // pending row itself is excluded by the same derivation GET uses.
                reviews: publishedReviews(rows, replyRows),
                review: toPublicReview({ ...doc, authorName: session.makerHandle }),
            })
        } catch (err) {
            apiLogger.error('Review failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ ok: false, error: 'server_error' }, 503)
        }
    })

    // Maker replies (FSA-03 remainder): the verified product owner answers a
    // review on their own site. Ordering mirrors the sponsor spot-auth rule
    // (routes/sponsor.ts:460-522): session first (401, before any DB work),
    // then the published review must exist (404, the helpful-vote rule), then
    // the verified-claim gate for THIS handle and THIS site (403 — an
    // unverified session, another site's owner, and a lapsed claim are the
    // same refusal). The reply is stored pending under the review queue's
    // rules, one per (review, maker): a re-submit edits and re-queues it.
    router.post('/sites/:slug/reviews/:id/replies', async (c) => {
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerAuthSession(token, resolveSecret()) : null
        if (!token || !session) {
            apiLogger.warn('Maker reply without a valid authenticated maker session', { slug: c.req.param('slug') })
            return c.json({ ok: false, error: 'unauthorized' }, 401)
        }

        const authorHandle = reviewAuthorKey(session.makerHandle)
        if (!authorHandle) {
            return c.json({ ok: false, error: 'invalid_request' }, 400)
        }

        const slug = (c.req.param('slug') ?? '').trim()
        const id = (c.req.param('id') ?? '').trim()
        if (!slug || !REVIEW_ID_RE.test(id)) {
            return c.json({ ok: false, error: 'not_found' }, 404)
        }

        let payload: unknown
        try {
            payload = await c.req.json()
        } catch {
            return c.json({ ok: false, error: 'invalid_request' }, 400)
        }
        const input = parseMakerReplyInput(payload)
        if (!input.ok) {
            return c.json({ ok: false, error: 'invalid_request', reason: input.reason }, 400)
        }

        try {
            const db = await resolveDb()
            if (!(await isSessionCurrent(db, session))) {
                return c.json({ ok: false, error: 'unauthorized' }, 401)
            }
            const reviews = db.collection(REVIEWS_COLLECTION)
            const review = await reviews.findOne({ _id: new ObjectId(id), slug })
            if (!review || !isPublishedReview(review)) {
                return c.json({ ok: false, error: 'not_found' }, 404)
            }

            // The claims read is the ownership proof; a store that cannot be
            // read is an outage (503), never a quiet unverified (403) and
            // never a pass. The handle filter mirrors votes' approved-claim
            // read (case-insensitive, anchored); the predicate above re-checks
            // handle, domain, approval and badge state against whatever came back.
            let claimRows: Record<string, unknown>[]
            try {
                claimRows = await db
                    .collection('claims')
                    .find({
                        status: 'approved',
                        makerHandle: { $regex: `^${escapeRegExp(session.makerHandle.trim())}$`, $options: 'i' },
                    })
                    .sort({ reviewedAt: -1 })
                    .toArray()
            } catch (err) {
                apiLogger.error('Maker reply refused: the claims store could not be read', {
                    error: err instanceof Error ? err.message : 'Unknown error',
                    slug,
                })
                return c.json({ ok: false, error: 'reviews_unavailable' }, 503)
            }
            const at = now()
            // The claim must also belong to this account, not only carry the same handle.
            const voter = { voterHandle: voterKey(session.makerHandle) ?? '', makerId: session.makerId, email: session.email }
            const verified = claimRows.some(
                (row) =>
                    isApprovedClaim(row, voter) &&
                    isVerifiedMakerReplyClaim(row, { makerHandleKey: authorHandle, slug, now: at, editorialSites: deps.editorialSites }),
            )
            if (!verified) {
                apiLogger.warn('Maker reply by a session with no verified claim for this site', { slug })
                return c.json({ ok: false, error: 'forbidden' }, 403)
            }

            if (!(await replyFenceOk(db))) {
                apiLogger.error('Maker reply refused: the unique fence is missing', { slug })
                return c.json({ ok: false, error: 'reviews_unavailable' }, 503)
            }

            const replies = db.collection(REVIEW_REPLIES_COLLECTION)
            const existing = await replies.findOne({ reviewId: id, authorHandle })
            const doc = buildMakerReplyDocument({
                reviewId: id,
                slug,
                makerHandle: session.makerHandle,
                body: input.body,
                now: at,
                createdAt: existing && existing.createdAt instanceof Date ? existing.createdAt : null,
            })
            if (!doc) {
                return c.json({ ok: false, error: 'invalid_request' }, 400)
            }

            let created = false
            if (!existing) {
                try {
                    await replies.insertOne({ ...doc, authorMakerId: session.makerId })
                    created = true
                } catch (err) {
                    // Two racing first-writes: one owns the row now, so this one edits it.
                    if (!isDuplicateReviewError(err)) throw err
                }
            }

            if (!created) {
                const edited = await replies.updateOne(
                    { reviewId: id, authorHandle, ...(await ownRowFilter(db, session)) },
                    {
                        $set: {
                            authorMakerId: session.makerId,
                            body: doc.body,
                            authorName: session.makerHandle,
                            updatedAt: doc.updatedAt ?? doc.createdAt,
                            // New words re-enter the queue, exactly as a review edit does.
                            status: 'pending',
                        },
                    },
                )
                if (edited.matchedCount === 0) return c.json({ ok: false, error: 'forbidden' }, 403)
            }

            return c.json({ ok: true, created, status: 'pending' })
        } catch (err) {
            apiLogger.error('Maker reply failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ ok: false, error: 'server_error' }, 503)
        }
    })

    // FSA-03 helpful votes: one per (review, maker-session voter), mirroring the launch
    // vote pattern in routes/votes.ts — auth first, unique fence, duplicate answers
    // created:false with the current count. Only a published review can receive one;
    // the count never touches the average or any editorial score.
    router.post('/sites/:slug/reviews/:id/helpful', async (c) => {
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerAuthSession(token, resolveSecret()) : null
        if (!token || !session) {
            apiLogger.warn('Helpful vote without a valid authenticated maker session', { slug: c.req.param('slug') })
            return c.json({ ok: false, error: 'unauthorized' }, 401)
        }

        const voterHandle = reviewAuthorKey(session.makerHandle)
        if (!voterHandle) {
            return c.json({ ok: false, error: 'invalid_request' }, 400)
        }

        const slug = (c.req.param('slug') ?? '').trim()
        const id = (c.req.param('id') ?? '').trim()
        if (!slug || !REVIEW_ID_RE.test(id)) {
            return c.json({ ok: false, error: 'not_found' }, 404)
        }

        try {
            const db = await resolveDb()
            if (!(await isSessionCurrent(db, session))) {
                return c.json({ ok: false, error: 'unauthorized' }, 401)
            }
            const reviews = db.collection(REVIEWS_COLLECTION)
            const review = await reviews.findOne({ _id: new ObjectId(id), slug })
            if (!review || !isPublishedReview(review)) {
                return c.json({ ok: false, error: 'not_found' }, 404)
            }

            if (!(await helpfulFenceOk(db))) {
                apiLogger.error('Helpful vote refused: the unique fence is missing', { slug })
                return c.json({ ok: false, error: 'reviews_unavailable' }, 503)
            }

            const doc = buildHelpfulVoteDocument({ reviewId: id, slug, voterHandle: session.makerHandle, now: now() })
            if (!doc) {
                return c.json({ ok: false, error: 'invalid_request' }, 400)
            }

            const helpful = db.collection(REVIEW_HELPFUL_COLLECTION)
            try {
                await helpful.insertOne({ ...doc })
            } catch (err) {
                if (isDuplicateReviewError(err)) {
                    return c.json({ ok: true, helpfulCount: helpfulCountOf(review), created: false })
                }
                throw err
            }

            let bumped: { matchedCount?: number }
            try {
                bumped = await reviews.updateOne({ _id: review._id }, { $inc: { helpfulCount: 1 } })
            } catch (err) {
                // Never count a vote the row cannot show, and never orphan the fence row
                // where a retry would read created:false against a count that never moved
                // (votes.ts rollback pattern): take the vote row back, then fail.
                await helpful.deleteOne({ reviewId: id, voterHandle: doc.voterHandle }).catch(() => undefined)
                throw err
            }
            if (!bumped.matchedCount) {
                // Never count a vote the row cannot show: take the vote row back.
                await helpful.deleteOne({ reviewId: id, voterHandle: doc.voterHandle }).catch(() => undefined)
                return c.json({ ok: false, error: 'server_error' }, 503)
            }

            const fresh = await reviews.findOne({ _id: review._id }).catch(() => null)
            return c.json({ ok: true, helpfulCount: helpfulCountOf(fresh ?? review) + (fresh ? 0 : 1), created: true })
        } catch (err) {
            apiLogger.error('Helpful vote failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ ok: false, error: 'server_error' }, 503)
        }
    })

    return router
}

export default createReviewsRouter()
