/**
 * GET and POST /api/launches/:slug/comments - the launch discussion.
 *
 * The read is public: a launch page shows its thread to anyone, signed in or not. The write needs
 * the maker session minted at submit, the same credential a vote uses, so the author of a comment
 * is a handle the site already trusted enough to publish a launch.
 *
 * The refusal order is deliberate. Authenticate, then check the launch is public, then check the
 * parent, then write. An anonymous caller never reaches the database, and a reply to a comment on
 * a different launch never does either.
 *
 * A store outage is an answer, not a throw: the page then shows the honest empty state instead of
 * failing to render. That is the same rule `routes/views.ts` follows.
 */
import { Hono } from 'hono'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import { verifyMakerAuthSession } from '../utils/maker-session'
import { isSessionCurrent } from '../utils/maker-handle'
import { extractBearerToken, makerSessionSecret } from './submit'
import {
    COMMENT_PAGE_SIZE,
    COMMENTS_COLLECTION,
    COMMENT_REPORTS_COLLECTION,
    COMMENT_UNIQUE_INDEX,
    PUBLIC_LAUNCH_STATUS,
    buildCommentDocument,
    buildCommentReportDocument,
    cleanBody,
    commentStatusOf,
    isDuplicateCommentReportError,
    readThread,
} from '../utils/comments'

/** The slice of the driver these routes need, so a test can pass a fake. */
export interface CommentsCollection {
    findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
    insertOne(doc: Record<string, unknown>): Promise<{ insertedId?: unknown }>
    deleteOne(filter: Record<string, unknown>): Promise<unknown>
    updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<unknown>
    createIndex?(keys: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>
    find(filter: Record<string, unknown>): {
        sort(order: Record<string, 1 | -1>): {
            limit(count: number): { toArray(): Promise<Array<Record<string, unknown>>> }
        }
    }
}

export interface CommentsDb {
    collection(name: string): CommentsCollection
}

export interface CommentsDeps {
    /** Resolve the database per request; production connects lazily, a test hands over a fake. */
    db?: () => Promise<CommentsDb>
    /** The maker session key; a test signs its own tokens with a fixed secret. */
    secret?: () => string
    /** The clock, so a test can assert the stored `createdAt`. */
    now?: () => Date
}

async function defaultDb(): Promise<CommentsDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as CommentsDb
}

function defaultSecret(): string {
    return makerSessionSecret(validateEnv())
}

const commentIndexesReady = new WeakSet<CommentsDb>()

/** Build the fence once per database, so a duplicate id never becomes a second stored comment. */
async function ensureCommentIndex(db: CommentsDb): Promise<void> {
    if (commentIndexesReady.has(db)) return
    await db.collection(COMMENTS_COLLECTION).createIndex?.(COMMENT_UNIQUE_INDEX, { unique: true })
    commentIndexesReady.add(db)
}

export function createCommentsRouter(deps: CommentsDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const resolveSecret = deps.secret ?? defaultSecret
    const now = deps.now ?? (() => new Date())

    router.get('/launches/:slug/comments', async (c) => {
        const slug = (c.req.param('slug') ?? '').trim()
        if (!slug) return c.json({ error: 'not_found' }, 404)

        try {
            const db = await resolveDb()
            const launch = await db
                .collection('submissions')
                .findOne({ slug, status: PUBLIC_LAUNCH_STATUS })
            if (!launch) return c.json({ error: 'not_found' }, 404)

            const rows = await db
                .collection(COMMENTS_COLLECTION)
                .find({ slug })
                // Newest first, then capped. The window has to be the newest comments, not the
                // oldest: sorted the other way, a busy launch would stop showing every new comment
                // once it passed the page size. `readThread` orders roots newest-first itself, so
                // the reply under a root still sits under it whatever order the rows arrive in.
                .sort({ createdAt: -1 })
                .limit(COMMENT_PAGE_SIZE)
                .toArray()

            // The thread the page renders: newest roots first, replies under their own root.
            return c.json({ ok: true, comments: readThread(rows) })
        } catch (err) {
            apiLogger.error('Reading comments failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ error: 'unavailable' }, 503)
        }
    })

    router.post('/launches/:slug/comments/:id/report', async (c) => {
        // Same gate as the write below: an authenticated maker session, checked before any database work.
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerAuthSession(token, resolveSecret()) : null
        if (!token || !session) {
            apiLogger.warn('Comment report without a valid authenticated maker session', { slug: c.req.param('slug') })
            return c.json({ error: 'unauthorized' }, 401)
        }

        const slug = (c.req.param('slug') ?? '').trim()
        const id = (c.req.param('id') ?? '').trim()
        if (!slug || !id) return c.json({ error: 'not_found' }, 404)

        try {
            const db = await resolveDb()
            if (!(await isSessionCurrent(db, session))) {
                return c.json({ error: 'unauthorized' }, 401)
            }
            const comments = db.collection(COMMENTS_COLLECTION)
            const target = await comments.findOne({ commentId: id, slug })
            // A hidden comment is already off the public page: reporting it changes nothing.
            if (!target || commentStatusOf(target) === 'hidden') {
                return c.json({ error: 'not_found' }, 404)
            }

            const reportDoc = buildCommentReportDocument({
                commentId: id,
                slug,
                reporterHandle: session.makerHandle,
                now: now(),
            })
            if (!reportDoc) return c.json({ error: 'invalid_request' }, 400)

            const reportCount = typeof target.reportCount === 'number' ? target.reportCount : 0
            const reports = db.collection(COMMENT_REPORTS_COLLECTION)
            const existing = await reports.findOne({
                commentId: id,
                slug,
                reporterHandle: reportDoc.reporterHandle,
            })
            if (existing) {
                return c.json({ ok: true, reported: true, alreadyReported: true, reportCount })
            }

            try {
                await reports.insertOne({ ...reportDoc })
            } catch (err) {
                // Two reports racing past the read above: the unique index picks one winner,
                // and the loser is simply an already-reported comment, not an error.
                if (!isDuplicateCommentReportError(err)) throw err
                return c.json({ ok: true, reported: true, alreadyReported: true, reportCount })
            }

            try {
                await comments.updateOne({ commentId: id, slug }, { $inc: { reportCount: 1 } })
            } catch (err) {
                await reports
                    .deleteOne({ commentId: id, reporterHandle: reportDoc.reporterHandle })
                    .catch(() => undefined)
                throw err
            }

            return c.json({ ok: true, reported: true, reportCount: reportCount + 1 })
        } catch (err) {
            apiLogger.error('Reporting a comment failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    router.post('/launches/:slug/comments', async (c) => {
        // Authenticate before the slug check and before any database work: an unauthenticated
        // caller (or a listing edit token from POST /api/submit) gets a 401 without reaching Mongo.
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerAuthSession(token, resolveSecret()) : null
        if (!token || !session) {
            apiLogger.warn('Comment without a valid authenticated maker session', { slug: c.req.param('slug') })
            return c.json({ error: 'unauthorized' }, 401)
        }

        const slug = (c.req.param('slug') ?? '').trim()
        if (!slug) return c.json({ error: 'not_found' }, 404)

        let payload: { body?: unknown; parentId?: unknown }
        try {
            payload = (await c.req.json()) as { body?: unknown; parentId?: unknown }
        } catch {
            return c.json({ error: 'invalid_request' }, 400)
        }

        const body = cleanBody(payload.body)
        if (!body) return c.json({ error: 'invalid_body' }, 400)

        const parentId =
            typeof payload.parentId === 'string' && payload.parentId.trim()
                ? payload.parentId.trim()
                : null
        if (payload.parentId !== undefined && payload.parentId !== null && !parentId) {
            return c.json({ error: 'invalid_parent' }, 400)
        }

        try {
            const db = await resolveDb()
            if (!(await isSessionCurrent(db, session))) {
                return c.json({ error: 'unauthorized' }, 401)
            }
            const launch = await db
                .collection('submissions')
                .findOne({ slug, status: PUBLIC_LAUNCH_STATUS })
            if (!launch) return c.json({ error: 'not_found' }, 404)

            // One reply level: the parent must exist on THIS launch and must itself be a comment.
            // A reply to a reply is refused rather than flattened, so the row's own parentId can
            // never describe a thread the page cannot draw.
            if (parentId) {
                const parent = await db
                    .collection(COMMENTS_COLLECTION)
                    .findOne({ commentId: parentId, slug })
                if (!parent || (typeof parent.parentId === 'string' && parent.parentId)) {
                    return c.json({ error: 'invalid_parent' }, 400)
                }
            }

            await ensureCommentIndex(db)
            const doc = buildCommentDocument({
                slug,
                body,
                authorHandle: session.makerHandle,
                parentId,
                now: now(),
            })
            if (!doc) return c.json({ error: 'invalid_request' }, 400)

            const result = await db.collection(COMMENTS_COLLECTION).insertOne({ ...doc })
            const insertedId = result.insertedId === undefined ? '' : String(result.insertedId)
            if (!insertedId) {
                // Never answer with a comment that has no id: the page would render it and then
                // have nothing to reply to it with.
                apiLogger.error('Comment stored without an id', { slug })
                return c.json({ error: 'server_error' }, 500)
            }

            // The board and the launch page show a comment count read from the submission row, so
            // a stored comment has to move that number in the same request. When it cannot, take
            // the comment back rather than leaving one the page will never count: the same fence
            // `routes/votes.ts` puts around its own increment.
            try {
                await db.collection('submissions').updateOne({ slug }, { $inc: { comments: 1 } })
            } catch (err) {
                await db
                    .collection(COMMENTS_COLLECTION)
                    .deleteOne({ commentId: doc.commentId })
                    .catch(() => undefined)
                throw err
            }

            return c.json({
                ok: true,
                comment: {
                    id: doc.commentId,
                    author: doc.authorName,
                    handle: doc.authorHandle,
                    time: doc.createdAt.toISOString(),
                    body: doc.body,
                    replies: [],
                },
            })
        } catch (err) {
            apiLogger.error('Writing a comment failed', {
                error: err instanceof Error ? err.message : 'Unknown error',
                slug,
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    return router
}

export default createCommentsRouter()
