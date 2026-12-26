import { readFileSync } from 'node:fs'
import { EMPTY_THREAD_COPY as _etcCTS, staticThreadState as _stsCTS } from './comments'
import { describe, it } from 'node:test'
import assert from 'node:assert'

import { listComments, postComment, reportComment, commentsUrl } from './comments'

// GOAL row 05: comments are real, stored and shown, not a placeholder.
// These tests are the contract the page depends on: a list that can be empty, a post that can be
// refused honestly, and never an invented comment.

const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
    })

/**
 * A fetch that answers with one JSON body. The cast is on the function, not on its result: casting
 * the response left the arrow typed as `Promise<typeof fetch>`, which is what the typecheck refused.
 */
const reply = (body: unknown, status = 200) =>
    (async () => json(body, status)) as unknown as typeof fetch

describe('commentsUrl', () => {
    it('builds one URL for both reading and writing', () => {
        assert.strictEqual(
            commentsUrl('https://api.example.com', 'quiet-mail'),
            'https://api.example.com/api/launches/quiet-mail/comments',
        )
    })

    it('survives a trailing slash on the base and a slug that needs encoding', () => {
        assert.strictEqual(
            commentsUrl('https://api.example.com/', 'my launch'),
            'https://api.example.com/api/launches/my%20launch/comments',
        )
    })
})

describe('listComments', () => {
    it('returns the thread the server sent, in the server order', async () => {
        const sent = [
            { id: 'c1', author: 'Ada', handle: 'ada', time: '2026-12-05T10:00:00.000Z', body: 'First.' },
        ]
        const result = await listComments({
            apiBase: 'https://api.example.com',
            slug: 'quiet-mail',
            fetchImpl: reply({ comments: sent }),
        })
        assert.strictEqual(result.kind, 'ok')
        if (result.kind !== 'ok') return
        assert.deepStrictEqual(result.comments, sent)
    })

    it('treats an empty thread as ok with no comments, not as an error', async () => {
        const result = await listComments({
            apiBase: 'https://api.example.com',
            slug: 'quiet-mail',
            fetchImpl: reply({ comments: [] }),
        })
        assert.deepStrictEqual(result, { kind: 'ok', comments: [] })
    })

    it('refuses a body it cannot trust instead of printing a half-comment', async () => {
        // A comment without an author or a body would render as an empty box on the page.
        const result = await listComments({
            apiBase: 'https://api.example.com',
            slug: 'quiet-mail',
            fetchImpl: reply({ comments: [{ id: 'c1' }] }),
        })
        assert.strictEqual(result.kind, 'failed')
    })

    it('says unavailable when the route is not deployed yet', async () => {
        const result = await listComments({
            apiBase: 'https://api.example.com',
            slug: 'quiet-mail',
            fetchImpl: reply({ error: 'unavailable' }, 503),
        })
        assert.strictEqual(result.kind, 'unavailable')
    })

    it('does not call the network at all when no API base is configured', async () => {
        let called = false
        const result = await listComments({
            apiBase: '',
            slug: 'quiet-mail',
            fetchImpl: (async () => {
                called = true
                return json({ comments: [] })
            }) as unknown as typeof fetch,
        })
        assert.deepStrictEqual(result, { kind: 'unconfigured' })
        assert.strictEqual(called, false, 'a static build must not attempt a fetch it has no host for')
    })
})

describe('postComment', () => {
    const base = 'https://api.example.com'

    it('sends the body as JSON with the token in the Authorization header only', async () => {
        let seen: { url: string; init: RequestInit } | null = null
        const result = await postComment({
            apiBase: base,
            slug: 'quiet-mail',
            token: 'session-token',
            body: 'How does the digest work?',
            fetchImpl: (async (url: string, init: RequestInit) => {
                seen = { url, init }
                return json({
                    comment: { id: 'c9', author: 'Jay', time: '2026-12-05T10:00:00.000Z', body: 'How does the digest work?' },
                })
            }) as unknown as typeof fetch,
        })

        assert.strictEqual(result.kind, 'ok')
        assert.ok(seen)
        const { url, init } = seen as { url: string; init: RequestInit }
        assert.strictEqual(url, `${base}/api/launches/quiet-mail/comments`)
        assert.strictEqual(init.method, 'POST')
        assert.strictEqual(
            (init.headers as Record<string, string>).Authorization,
            'Bearer session-token',
        )
        assert.strictEqual(
            url.includes('session-token'),
            false,
            'the token must never ride in the URL, where a log or referrer would keep it',
        )
        assert.deepStrictEqual(JSON.parse(String(init.body)), { body: 'How does the digest work?' })
    })

    it('carries a parentId only when the comment is a reply', async () => {
        let body = ''
        await postComment({
            apiBase: base,
            slug: 'quiet-mail',
            token: 't',
            body: 'Agreed.',
            parentId: 'c1',
            fetchImpl: (async (_url: string, init: RequestInit) => {
                body = String(init.body)
                return json({ comment: { id: 'c2', author: 'A', time: '2026-12-05T10:00:00.000Z', body: 'Agreed.' } })
            }) as unknown as typeof fetch,
        })
        assert.deepStrictEqual(JSON.parse(body), { body: 'Agreed.', parentId: 'c1' })
    })

    it('answers unauthorized when the session has expired', async () => {
        const result = await postComment({
            apiBase: base,
            slug: 'quiet-mail',
            token: 'stale',
            body: 'Hello there',
            fetchImpl: reply({ error: 'unauthorized' }, 401),
        })
        assert.strictEqual(result.kind, 'unauthorized')
    })

    it('answers too_short and too_long before touching the network', async () => {
        let called = false
        const fetchImpl = (async () => {
            called = true
            return json({})
        }) as unknown as typeof fetch

        const short = await postComment({ apiBase: base, slug: 's', token: 't', body: ' a ', fetchImpl })
        const long = await postComment({
            apiBase: base,
            slug: 's',
            token: 't',
            body: 'x'.repeat(2001),
            fetchImpl,
        })

        assert.strictEqual(short.kind, 'too_short')
        assert.strictEqual(long.kind, 'too_long')
        assert.strictEqual(called, false, 'the page knows these limits and must not spend a round trip')
    })

    it('refuses an anonymous post without a token', async () => {
        const result = await postComment({
            apiBase: base,
            slug: 'quiet-mail',
            token: '',
            body: 'Hello there',
            fetchImpl: reply({ comment: {} }),
        })
        assert.strictEqual(result.kind, 'unauthorized')
    })

    it('answers not_found for a launch that is not on the board', async () => {
        const result = await postComment({
            apiBase: base,
            slug: 'ghost',
            token: 't',
            body: 'Hello there',
            fetchImpl: reply({ error: 'not_found' }, 404),
        })
        assert.strictEqual(result.kind, 'not_found')
    })
})

describe('reportComment', () => {
    const base = 'https://api.example.com'

    it('posts to the comment report URL with the token in the Authorization header only', async () => {
        let seen: { url: string; init: RequestInit } | null = null
        const result = await reportComment({
            apiBase: base,
            slug: 'quiet-mail',
            commentId: 'c1',
            token: 'session-token',
            fetchImpl: (async (url: string, init: RequestInit) => {
                seen = { url, init }
                return json({ ok: true, reported: true, reportCount: 1 })
            }) as unknown as typeof fetch,
        })
        assert.strictEqual(result.kind, 'ok')
        assert.ok(seen)
        const { url, init } = seen as { url: string; init: RequestInit }
        assert.strictEqual(url, `${base}/api/launches/quiet-mail/comments/c1/report`)
        assert.strictEqual(init.method, 'POST')
        assert.strictEqual((init.headers as Record<string, string>).Authorization, 'Bearer session-token')
        assert.strictEqual(url.includes('session-token'), false)
    })

    it('refuses an anonymous report and an unconfigured build without touching the network', async () => {
        let called = false
        const fetchImpl = (async () => {
            called = true
            return json({ ok: true })
        }) as unknown as typeof fetch
        assert.strictEqual(
            (await reportComment({ apiBase: base, slug: 's', commentId: 'c1', token: '', fetchImpl })).kind,
            'unauthorized',
        )
        assert.strictEqual(
            (await reportComment({ apiBase: '', slug: 's', commentId: 'c1', token: 't', fetchImpl })).kind,
            'unconfigured',
        )
        assert.strictEqual(called, false)
    })

    it('maps 401, 404 and 503 to their honest kinds', async () => {
        const attempt = (status: number) =>
            reportComment({
                apiBase: base,
                slug: 's',
                commentId: 'c1',
                token: 't',
                fetchImpl: reply({ error: 'x' }, status),
            })
        assert.strictEqual((await attempt(401)).kind, 'unauthorized')
        assert.strictEqual((await attempt(404)).kind, 'not_found')
        assert.strictEqual((await attempt(503)).kind, 'unavailable')
        assert.deepStrictEqual(await attempt(500), { kind: 'failed', status: 500 })
    })
})

// Joined from comment-thread-static.test.ts
;(() => {
const EMPTY_THREAD_COPY = _etcCTS; const staticThreadState = _stsCTS;
/**
 * A static launch page must not claim the thread is empty.
 *
 * The page is built once, without a database, and `lib/comment-thread-client.ts` fills the thread
 * in the browser. The failure this guards against was live: the component printed "No comments
 * yet" in the built HTML for every launch, so a launch with stored comments painted a false
 * sentence until the client's fetch landed - and a reader with no JavaScript, or a slow fetch,
 * kept it.
 *
 * The decision is a single function so the component and the client cannot disagree about it.
 */

// Only comments are removed, and nothing else: the earlier helper also dropped every `{...}`
// expression, which deleted `{EMPTY_THREAD_COPY}` and made this file fail on correct code.
const withoutComments = (source: string) =>
    source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('what a built thread may say', () => {
    it('never says the thread is empty on a page a client will fill', () => {
        // 0 stored comments is the build-time array; the client has not asked yet.
        assert.equal(staticThreadState(0, true), 'awaiting-client')
        // Two stored comments still cannot be in the HTML: it was built without a database.
        assert.equal(staticThreadState(2, true), 'awaiting-client')
    })

    it('keeps the honest empty state where no client will fill the thread', () => {
        // design-system.astro renders the thread with no slug and no client: an empty list there
        // is the whole truth, so the sentence is accurate.
        assert.equal(staticThreadState(0, false), 'empty')
    })

    it('prints comments when it is handed them', () => {
        assert.equal(staticThreadState(2, false), 'filled')
    })
})

describe('the thread takes its state from that decision', () => {
    const thread = readFileSync(
        new URL('../components/CommentThread.astro', import.meta.url),
        'utf8'
    )

    it('asks the decision instead of testing the array itself', () => {
        assert.match(thread, /staticThreadState\(comments\.length, slug\.length > 0\)/)
    })

    it('does not print the empty sentence in the client-filled path', () => {
        const code = withoutComments(thread)
        // The sentence may only come from the shared constant, which only the 'empty' branch uses.
        assert.doesNotMatch(code, /No comments yet\./)
        assert.match(code, /state === 'empty'/)
        assert.match(code, /EMPTY_THREAD_COPY/)
    })
})

describe('the thread is never blank while its fetch is in flight (J-22)', () => {
    const client = readFileSync(new URL('./comment-thread-client.ts', import.meta.url), 'utf8')

    const mountAt = (src: string) => src.indexOf('mountCommentThread')
    const pendingAt = (src: string) => {
        const mount = mountAt(src)
        return mount > -1 && src.indexOf('dataset.commentLoading') > mount ? src.indexOf('thread.replaceChildren(', mount) : -1
    }
    const fetchAt = (src: string) => src.indexOf('await listComments')

    it('paints a pending line into the thread before the fetch resolves', () => {
        assert.match(client, /Loading the discussion/, 'pending copy exists in the client')
        assert.match(client, /dataset\.commentLoading/, 'pending node is marked (data-comment-loading) for guards/probes')
        assert.ok(pendingAt(client) > -1 && fetchAt(client) > pendingAt(client), 'the pending paint precedes the listComments await')
    })

    it('clears the pending line on the paths that say nothing (unconfigured / not found)', () => {
        const unconfigured = client.slice(client.indexOf("loaded.kind === 'unconfigured'"))
        assert.match(unconfigured, /thread\.replaceChildren\(\)/, 'unconfigured clears pending before returning')
        assert.match(client, /loaded\.kind === 'not_found'\) \{[^}]*thread\.replaceChildren\(\)/, 'not-found clears pending before returning')
    })

    it('negative control: a client with no pending paint fails the ordering check', () => {
        const bare = 'const loaded = await listComments({ apiBase, slug })'
        assert.strictEqual(pendingAt(bare), -1, 'the bare fixture has no pending paint to order')
        assert.ok(fetchAt(client) > -1 && pendingAt(client) > -1, 'the real client paints pending')
    })
})

describe('one source of truth for the sentence', () => {
    it('the client prints the same constant the component does', () => {
        const client = readFileSync(new URL('./comment-thread-client.ts', import.meta.url), 'utf8')
        assert.match(client, /EMPTY_THREAD_COPY/)
        assert.doesNotMatch(client, /'No comments yet\. Thoughtful questions get the best maker replies\.'/)
        assert.ok(EMPTY_THREAD_COPY.startsWith('No comments yet.'))
    })
})
})()
