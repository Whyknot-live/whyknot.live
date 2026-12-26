import { describe, it } from 'node:test'
import assert from 'node:assert'

import { createCommentsRouter, type CommentsCollection, type CommentsDb } from '../routes/comments'
import { signMakerAuthSession, signMakerSession } from '../utils/maker-session'
import {
    COMMENTS_COLLECTION,
    COMMENT_REPORTS_COLLECTION,
    COMMENT_UNIQUE_INDEX,
    MAX_COMMENT_BODY,
    buildCommentDocument,
    cleanBody,
    readThread,
} from '../utils/comments'

const SECRET = 'comment_test_secret_at_least_32_characters'
const NOW = new Date('2026-12-05T10:00:00.000Z')

type Row = Record<string, unknown>

function makeCollection(overrides: Partial<CommentsCollection> = {}): CommentsCollection {
    const unused = async (): Promise<never> => {
        throw new Error('the route called a collection method this fake does not expect')
    }
    const findResult = () => {
        throw new Error('the test forgot to provide find()')
    }
    const collection: CommentsCollection = {
        findOne: unused,
        insertOne: unused,
        deleteOne: unused,
        updateOne: unused,
        find: findResult,
    }
    return Object.assign(collection, overrides)
}

interface FakeOptions {
    launches?: Row[]
    comments?: Row[]
    reports?: Row[]
    /** The negative control: any database access throws, so a route that touched the store fails. */
    throwOnUse?: boolean
    /** The other negative control: the count cannot move, so the comment must not stay. */
    failIncrement?: boolean
}

function fakeDb(options: FakeOptions = {}) {
    const launches = options.launches ?? []
    const rows = options.comments ?? []
    const reports = options.reports ?? []
    /** Every count the route moved, and every sort it asked for, so a test reads what it did. */
    const increments: Array<{ slug: unknown; update: Row }> = []
    const sorts: Row[] = []
    const indexes: Array<{ keys: Row; options?: Row }> = []

    function collection(name: string): CommentsCollection {
        if (options.throwOnUse) throw new Error('the database must not be touched')

        if (name === 'submissions') {
            return makeCollection({
                findOne: async (filter) =>
                    launches.find(
                        (row) =>
                            row.slug === filter.slug &&
                            (filter.status === undefined || row.status === filter.status)
                    ) ?? null,
                updateOne: async (filter, update) => {
                    if (options.failIncrement) throw new Error('the count could not move')
                    increments.push({ slug: filter.slug, update })
                    return { modifiedCount: 1 }
                },
            })
        }

        if (name === 'makers') return makeCollection({ findOne: async (filter) => ({ makerId: filter.makerId }), })

        if (name === COMMENT_REPORTS_COLLECTION) {
            return makeCollection({
                findOne: async (filter) =>
                    reports.find(
                        (row) =>
                            row.commentId === filter.commentId &&
                            (filter.slug === undefined || row.slug === filter.slug) &&
                            (filter.reporterHandle === undefined || row.reporterHandle === filter.reporterHandle)
                    ) ?? null,
                insertOne: async (doc) => {
                    // The unique index stands behind this check in the real store.
                    const duplicate = reports.some(
                        (row) => row.commentId === doc.commentId && row.reporterHandle === doc.reporterHandle
                    )
                    if (duplicate) {
                        const err = new Error('E11000 duplicate key') as Error & { code?: number }
                        err.code = 11000
                        throw err
                    }
                    reports.push(doc)
                    return { insertedId: doc.commentId }
                },
            })
        }

        if (name === COMMENTS_COLLECTION) {
            return makeCollection({
                createIndex: async (keys, options) => {
                    indexes.push({ keys, options })
                    return 'comments_commentId_unique'
                },
                findOne: async (filter) =>
                    rows.find(
                        (row) =>
                            row.commentId === filter.commentId &&
                            (filter.slug === undefined || row.slug === filter.slug)
                    ) ?? null,
                updateOne: async (filter, update) => {
                    const row = rows.find(
                        (item) =>
                            item.commentId === filter.commentId &&
                            (filter.slug === undefined || item.slug === filter.slug)
                    )
                    if (!row) return { matchedCount: 0, modifiedCount: 0 }
                    const inc = (update.$inc ?? {}) as Row
                    for (const [key, value] of Object.entries(inc)) {
                        row[key] = (typeof row[key] === 'number' ? (row[key] as number) : 0) + (value as number)
                    }
                    const set = (update.$set ?? {}) as Row
                    for (const [key, value] of Object.entries(set)) row[key] = value
                    return { matchedCount: 1, modifiedCount: 1 }
                },
                insertOne: async (doc) => {
                    rows.push(doc)
                    return { insertedId: doc.commentId }
                },
                deleteOne: async (filter) => {
                    const index = rows.findIndex((row) => row.commentId === filter.commentId)
                    if (index >= 0) rows.splice(index, 1)
                    return { deletedCount: index >= 0 ? 1 : 0 }
                },
                find: (filter) => ({
                    sort: (order) => {
                        sorts.push(order)
                        return {
                            limit: (count: number) => ({
                                toArray: async () =>
                                    rows
                                        .filter(
                                            (row) => filter.slug === undefined || row.slug === filter.slug
                                        )
                                        .slice(0, count),
                            }),
                        }
                    },
                }),
            })
        }

        throw new Error(`unexpected collection ${name}`)
    }

    return { db: { collection } as CommentsDb, launches, rows, reports, increments, sorts, indexes }
}

function launch(overrides: Row = {}): Row {
    return { slug: 'quiet-mail', status: 'approved', ...overrides }
}

function routerFor(db: CommentsDb) {
    return createCommentsRouter({ db: async () => db, secret: () => SECRET, now: () => NOW })
}

async function post(
    router: ReturnType<typeof routerFor>,
    slug: string,
    payload: unknown,
    session: { slug?: string; makerHandle: string; makerId?: string; email?: string } | null = { slug, makerHandle: 'jay' }
) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (session) {
        const normalized = session.makerHandle.trim().toLowerCase()
        headers.Authorization = `Bearer ${await signMakerAuthSession(
            {
                makerId: session.makerId ?? `maker-${normalized}`,
                makerHandle: session.makerHandle,
                email: session.email ?? `${normalized}@example.com`,
            },
            SECRET
        )}`
    }
    return router.request(`/launches/${slug}/comments`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
    })
}

async function report(
    router: ReturnType<typeof routerFor>,
    slug: string,
    id: string,
    session: { slug: string; makerHandle: string } | null = { slug, makerHandle: 'jay' }
) {
    const headers: Record<string, string> = {}
    if (session) {
        const normalized = session.makerHandle.trim().toLowerCase()
        headers.Authorization = `Bearer ${await signMakerAuthSession(
            {
                makerId: `maker-${normalized}`,
                makerHandle: session.makerHandle,
                email: `${normalized}@example.com`,
            },
            SECRET
        )}`
    }
    return router.request(`/launches/${slug}/comments/${id}/report`, { method: 'POST', headers })
}

describe('cleanBody', () => {
    it('collapses the whitespace a comment box produces', () => {
        assert.strictEqual(cleanBody('  How   does\n\n\n\nthe digest work?  '), 'How does\n\nthe digest work?')
    })

    it('drops control characters but keeps the newlines a person typed', () => {
        assert.strictEqual(cleanBody('one\u0000two\nthree'), 'onetwo\nthree')
    })

    it('refuses a body that is not a comment at all', () => {
        assert.strictEqual(cleanBody(''), null)
        assert.strictEqual(cleanBody('  a  '), null, 'one character is not an answer')
        assert.strictEqual(cleanBody('x'.repeat(MAX_COMMENT_BODY + 1)), null)
        assert.strictEqual(cleanBody(42), null)
        assert.strictEqual(cleanBody(undefined), null)
    })

    it('accepts the exact limits', () => {
        assert.strictEqual(cleanBody('ok'), 'ok')
        assert.strictEqual(cleanBody('x'.repeat(MAX_COMMENT_BODY)), 'x'.repeat(MAX_COMMENT_BODY))
    })
})

describe('buildCommentDocument', () => {
    it('stores the handle, the text and the parent, and nothing else', () => {
        const doc = buildCommentDocument({
            slug: 'quiet-mail',
            authorHandle: 'Jay',
            body: 'Real question.',
            now: NOW,
        })
        assert.ok(doc)
        assert.strictEqual(doc!.slug, 'quiet-mail')
        assert.strictEqual(doc!.authorHandle, 'jay', 'the handle is the key, so it is normalised')
        assert.strictEqual(doc!.parentId, null)
        assert.deepStrictEqual(Object.keys(doc!).sort(), [
            'authorHandle',
            'authorName',
            'body',
            'commentId',
            'createdAt',
            'parentId',
            'slug',
        ])
    })

    it('refuses a body or a handle that cannot be stored', () => {
        assert.strictEqual(
            buildCommentDocument({ slug: 's', authorHandle: 'jay', body: ' ', now: NOW }),
            null,
        )
        assert.strictEqual(
            buildCommentDocument({ slug: 's', authorHandle: '  ', body: 'fine', now: NOW }),
            null,
        )
    })

    it('makes ids that sort by time', () => {
        const first = buildCommentDocument({ slug: 's', authorHandle: 'a', body: 'one', now: new Date('2026-12-05T10:00:00Z'), suffix: 'a' })!
        const second = buildCommentDocument({ slug: 's', authorHandle: 'a', body: 'two', now: new Date('2026-12-05T10:00:01Z'), suffix: 'b' })!
        assert.ok(first.commentId < second.commentId)
    })
})

describe('readThread', () => {
    const at = (second: number) => new Date(Date.UTC(2026, 11, 5, 10, 0, second))

    it('nests one reply level under its root, oldest replies first', () => {
        const thread = readThread([
            { commentId: 'c1', body: 'root', authorName: 'Ada', authorHandle: 'ada', parentId: null, createdAt: at(1) },
            { commentId: 'r2', body: 'second', authorName: 'Bo', authorHandle: 'bo', parentId: 'c1', createdAt: at(3) },
            { commentId: 'r1', body: 'first', authorName: 'Cy', authorHandle: 'cy', parentId: 'c1', createdAt: at(2) },
        ])
        assert.strictEqual(thread.length, 1)
        assert.deepStrictEqual(thread[0].replies?.map((reply) => reply.body), ['first', 'second'])
    })

    it('drops a reply whose root is gone instead of promoting it', () => {
        const thread = readThread([
            { commentId: 'r1', body: 'orphan', authorName: 'Ada', authorHandle: 'ada', parentId: 'gone', createdAt: at(2) },
        ])
        assert.deepStrictEqual(thread, [], 'an orphan is not a comment a reader ever chose to write here')
    })

    it('keeps nothing below one level', () => {
        // A reply pointing at a reply has no root, so it is dropped rather than drawn one level up.
        const thread = readThread([
            { commentId: 'c1', body: 'root', authorName: 'A', authorHandle: 'a', parentId: null, createdAt: at(1) },
            { commentId: 'r1', body: 'reply', authorName: 'B', authorHandle: 'b', parentId: 'c1', createdAt: at(2) },
            { commentId: 'x1', body: 'deeper', authorName: 'C', authorHandle: 'c', parentId: 'r1', createdAt: at(3) },
        ])
        assert.strictEqual(thread[0].replies?.length, 1)
        assert.strictEqual(
            JSON.stringify(thread).includes('deeper'),
            false,
            'a second level must never reach the page',
        )
    })

    it('drops a hidden comment and its replies, but keeps a legacy row with no status', () => {
        const thread = readThread([
            { commentId: 'h1', body: 'hidden words', authorName: 'Ada', authorHandle: 'ada', parentId: null, status: 'hidden', createdAt: at(4) },
            { commentId: 'hr1', body: 'reply to hidden', authorName: 'Bo', authorHandle: 'bo', parentId: 'h1', createdAt: at(5) },
            { commentId: 'c1', body: 'root', authorName: 'Cy', authorHandle: 'cy', parentId: null, createdAt: at(2) },
            { commentId: 'hr2', body: 'hidden reply', authorName: 'Di', authorHandle: 'di', parentId: 'c1', status: 'hidden', createdAt: at(3) },
            { commentId: 'r1', body: 'visible reply', authorName: 'Ed', authorHandle: 'ed', parentId: 'c1', createdAt: at(3) },
            // Negative control: no status at all is a legacy published row, never hidden.
            { commentId: 'c2', body: 'legacy words', authorName: 'Fi', authorHandle: 'fi', parentId: null, createdAt: at(1) },
        ])
        assert.deepStrictEqual(thread.map((comment) => comment.body).sort(), ['legacy words', 'root'])
        const root = thread.find((comment) => comment.body === 'root')
        assert.deepStrictEqual(root?.replies?.map((reply) => reply.body), ['visible reply'])
        assert.strictEqual(JSON.stringify(thread).includes('hidden'), false)
    })

    it('drops a row with no body or no author rather than rendering a blank comment', () => {
        const thread = readThread([
            { commentId: 'c1', body: '', authorName: 'A', parentId: null, createdAt: at(1) },
            { commentId: 'c2', body: 'fine', parentId: null, createdAt: at(2) },
        ])
        assert.deepStrictEqual(thread, [])
    })
})

describe('GET /api/launches/:slug/comments', () => {
    it('answers 404 for a launch that is not on the board', async () => {
        const { db } = fakeDb({ launches: [launch({ status: 'queued' })] })
        const response = await routerFor(db).request('/launches/quiet-mail/comments')
        assert.strictEqual(response.status, 404)
    })

    it('reads the newest window, not the oldest', async () => {
        // Sorted the other way, a launch past the page size would never show a new comment again.
        const { db, sorts } = fakeDb({ launches: [launch()] })
        await routerFor(db).request('/launches/quiet-mail/comments')
        assert.deepStrictEqual(sorts, [{ createdAt: -1 }])
    })

    it('answers an empty thread for a launch with no comments', async () => {
        const { db } = fakeDb({ launches: [launch()] })
        const response = await routerFor(db).request('/launches/quiet-mail/comments')
        assert.strictEqual(response.status, 200)
        assert.deepStrictEqual(await response.json(), { ok: true, comments: [] })
    })

    it('never serves a hidden comment, and still serves a legacy row with no status', async () => {
        const { db } = fakeDb({
            launches: [launch()],
            comments: [
                { commentId: 'h1', slug: 'quiet-mail', body: 'hidden words', authorName: 'Ada', authorHandle: 'ada', parentId: null, status: 'hidden', createdAt: new Date('2026-12-05T10:00:03.000Z') },
                { commentId: 'c1', slug: 'quiet-mail', body: 'legacy words', authorName: 'Bo', authorHandle: 'bo', parentId: null, createdAt: new Date('2026-12-05T10:00:02.000Z') },
                { commentId: 'c2', slug: 'quiet-mail', body: 'published words', authorName: 'Cy', authorHandle: 'cy', parentId: null, status: 'published', createdAt: new Date('2026-12-05T10:00:01.000Z') },
            ],
        })
        const response = await routerFor(db).request('/launches/quiet-mail/comments')
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as { comments: Array<{ id: string }> }
        assert.deepStrictEqual(body.comments.map((comment) => comment.id), ['c1', 'c2'])
    })

    it('answers unavailable, not a throw, when the store is down', async () => {
        const { db } = fakeDb({ throwOnUse: true })
        const response = await routerFor(db).request('/launches/quiet-mail/comments')
        assert.strictEqual(response.status, 503)
    })
})

describe('POST /api/launches/:slug/comments', () => {
    it('refuses an anonymous post without touching the store', async () => {
        const { db } = fakeDb({ throwOnUse: true })
        const response = await post(routerFor(db), 'quiet-mail', { body: 'Hello there' }, null)
        assert.strictEqual(response.status, 401)
    })

    it('refuses a listing edit token from POST /api/submit with 401 without touching the store', async () => {
        const { db } = fakeDb({ throwOnUse: true })
        const editToken = await signMakerSession({ slug: 'quiet-mail', makerHandle: 'jay' }, SECRET)
        const response = await routerFor(db).request('/launches/quiet-mail/comments', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${editToken}`,
            },
            body: JSON.stringify({ body: 'Hello there' }),
        })
        assert.strictEqual(response.status, 401)
        assert.deepStrictEqual(await response.json(), { error: 'unauthorized' })
    })

    it('refuses a body that is not a comment', async () => {
        const { db, rows } = fakeDb({ launches: [launch()] })
        const response = await post(routerFor(db), 'quiet-mail', { body: ' a ' })
        assert.strictEqual(response.status, 400)
        assert.strictEqual(rows.length, 0)
    })

    it('refuses a comment on a launch that is not public', async () => {
        const { db, rows } = fakeDb({ launches: [launch({ status: 'queued' })] })
        const response = await post(routerFor(db), 'quiet-mail', { body: 'Hello there' })
        assert.strictEqual(response.status, 404)
        assert.strictEqual(rows.length, 0)
    })

    it('stores a comment and answers the public shape the page renders', async () => {
        const { db, rows } = fakeDb({ launches: [launch()] })
        const response = await post(routerFor(db), 'quiet-mail', { body: 'How does the digest work?' })
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as { ok: boolean; comment: Record<string, unknown> }
        assert.strictEqual(body.ok, true)
        assert.strictEqual(body.comment.author, 'jay')
        assert.strictEqual(body.comment.body, 'How does the digest work?')
        assert.strictEqual(body.comment.time, NOW.toISOString())
        assert.strictEqual(rows.length, 1)
        assert.strictEqual(rows[0].slug, 'quiet-mail')
    })

    it('gives same-second comments distinct ids behind one unique index per database', async () => {
        const { db, rows, indexes } = fakeDb({ launches: [launch()] })
        const router = routerFor(db)
        assert.strictEqual((await post(router, 'quiet-mail', { body: 'First question.' })).status, 200)
        assert.strictEqual((await post(router, 'quiet-mail', { body: 'Second question.' })).status, 200)
        assert.strictEqual(rows.length, 2)
        assert.notStrictEqual(rows[0].commentId, rows[1].commentId)
        assert.match(String(rows[0].commentId), /^20261205100000jay-[0-9a-f]{16}$/)
        assert.deepStrictEqual(indexes, [
            { keys: COMMENT_UNIQUE_INDEX, options: { unique: true } },
        ])
    })

    it('moves the board count in the same request that stores the comment', async () => {
        const { db, increments } = fakeDb({ launches: [launch()] })
        const response = await post(routerFor(db), 'quiet-mail', { body: 'How does the digest work?' })
        assert.strictEqual(response.status, 200)
        assert.deepStrictEqual(increments, [
            { slug: 'quiet-mail', update: { $inc: { comments: 1 } } },
        ])
    })

    it('takes the comment back when the count cannot move', async () => {
        // Negative control: a comment the board never counts is one a reader cannot find, so the
        // answer has to be a failure and the row has to be gone - not a 200 over a lost comment.
        const { db, rows, increments } = fakeDb({ launches: [launch()], failIncrement: true })
        const response = await post(routerFor(db), 'quiet-mail', { body: 'How does the digest work?' })
        assert.strictEqual(response.status, 500)
        assert.strictEqual(rows.length, 0)
        assert.strictEqual(increments.length, 0)
    })

    it('accepts a reply to a top-level comment', async () => {
        const { db, rows } = fakeDb({
            launches: [launch()],
            comments: [{ commentId: 'c1', slug: 'quiet-mail', parentId: null, body: 'root', authorName: 'A' }],
        })
        const response = await post(routerFor(db), 'quiet-mail', { body: 'Agreed.', parentId: 'c1' })
        assert.strictEqual(response.status, 200)
        assert.strictEqual(rows.length, 2)
        assert.strictEqual(rows[1].parentId, 'c1')
    })

    it('refuses a reply to a reply, so no thread nests past one level', async () => {
        const { db, rows } = fakeDb({
            launches: [launch()],
            comments: [
                { commentId: 'c1', slug: 'quiet-mail', parentId: null, body: 'root', authorName: 'A' },
                { commentId: 'r1', slug: 'quiet-mail', parentId: 'c1', body: 'reply', authorName: 'B' },
            ],
        })
        const response = await post(routerFor(db), 'quiet-mail', { body: 'Deeper.', parentId: 'r1' })
        assert.strictEqual(response.status, 400)
        assert.strictEqual(rows.length, 2)
    })

    it('refuses a reply to a comment on another launch', async () => {
        const { db, rows } = fakeDb({
            launches: [launch()],
            comments: [{ commentId: 'other', slug: 'other-launch', parentId: null, body: 'root', authorName: 'A' }],
        })
        const response = await post(routerFor(db), 'quiet-mail', { body: 'Wrong thread.', parentId: 'other' })
        assert.strictEqual(response.status, 400)
        assert.strictEqual(rows.length, 1)
    })

    it('refuses a parentId that is not a string', async () => {
        const { db } = fakeDb({ launches: [launch()] })
        const response = await post(routerFor(db), 'quiet-mail', { body: 'Hello there', parentId: 7 })
        assert.strictEqual(response.status, 400)
    })
})

describe('POST /api/launches/:slug/comments/:id/report', () => {
    const seeded = () => [{ commentId: 'c1', slug: 'quiet-mail', body: 'root', authorName: 'Ada', authorHandle: 'ada', parentId: null, createdAt: NOW }]

    it('creates one report row per reporter and moves reportCount once per reporter', async () => {
        const { db, rows, reports } = fakeDb({ launches: [launch()], comments: seeded() })
        const router = routerFor(db)

        const first = await report(router, 'quiet-mail', 'c1')
        assert.strictEqual(first.status, 200)
        assert.deepStrictEqual(await first.json(), { ok: true, reported: true, reportCount: 1 })
        assert.strictEqual(reports.length, 1)
        assert.strictEqual(reports[0].commentId, 'c1')
        assert.strictEqual(reports[0].slug, 'quiet-mail')
        assert.strictEqual(reports[0].reporterHandle, 'jay')
        assert.strictEqual(rows[0].reportCount, 1)

        const again = await report(router, 'quiet-mail', 'c1')
        assert.strictEqual(again.status, 200)
        const againBody = (await again.json()) as Row
        assert.strictEqual(againBody.alreadyReported, true)
        assert.strictEqual(againBody.reportCount, 1, 'a second report by the same reporter is not a second vote')
        assert.strictEqual(reports.length, 1)
        assert.strictEqual(rows[0].reportCount, 1)

        const other = await report(router, 'quiet-mail', 'c1', { slug: 'quiet-mail', makerHandle: 'sam' })
        assert.strictEqual(other.status, 200)
        assert.strictEqual(((await other.json()) as Row).reportCount, 2)
        assert.strictEqual(reports.length, 2)
        assert.strictEqual(rows[0].reportCount, 2)
    })

    it('refuses an anonymous report without touching the store', async () => {
        const { db } = fakeDb({ throwOnUse: true })
        const response = await report(routerFor(db), 'quiet-mail', 'c1', null)
        assert.strictEqual(response.status, 401)
    })

    it('404s an unknown comment and a hidden comment, storing no report either way', async () => {
        const unknown = fakeDb({ launches: [launch()], comments: seeded() })
        assert.strictEqual((await report(routerFor(unknown.db), 'quiet-mail', 'nope')).status, 404)
        assert.strictEqual(unknown.reports.length, 0)

        const hidden = fakeDb({
            launches: [launch()],
            comments: [{ ...seeded()[0], status: 'hidden' }],
        })
        assert.strictEqual((await report(routerFor(hidden.db), 'quiet-mail', 'c1')).status, 404)
        assert.strictEqual(hidden.reports.length, 0)
    })
})

describe('the page and the store agree on the limits', () => {
    it('reads the form the launch page renders, so the two cannot drift apart', async () => {
        const { readFileSync } = await import('node:fs')
        // The form's own maxlength is the number a person is actually held to; the store's limit
        // must not be smaller, or a comment the page accepted is silently truncated.
        const form = readFileSync(new URL('../../../frontend/src/components/CommentForm.astro', import.meta.url), 'utf8')
        // The attribute is written with quotes, which the first version of this pattern did not
        // allow: it read 0 and failed on a form that was right.
        const maxlength = Number(/maxlength=\{?['"]?(\d+)/.exec(form)?.[1] ?? 0)
        assert.strictEqual(maxlength, MAX_COMMENT_BODY, 'the form and the store must accept the same length')
    })
})
