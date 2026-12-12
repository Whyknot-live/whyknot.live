import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
    BUILD_FETCH_TIMEOUT_MS,
    createCachedBuildFetch,
    createCachedJsonListFetch,
} from './build-fetch-cache'

function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

describe('createCachedBuildFetch', () => {
    it('deduplicates calls per normalized apiBase and fetchImpl identity', async () => {
        let calls = 0
        const loader = createCachedBuildFetch<string>(async (base) => {
            calls += 1
            return `loaded:${base}`
        })

        const fetchA = (async () => jsonResponse({})) as unknown as typeof fetch
        const fetchB = (async () => jsonResponse({})) as unknown as typeof fetch

        const [first, second, third] = await Promise.all([
            loader('https://api.example.test', fetchA),
            loader('  https://api.example.test///  ', fetchA),
            loader('https://api.example.test/', fetchA),
        ])

        assert.equal(calls, 1)
        assert.equal(first, 'loaded:https://api.example.test')
        assert.equal(second, first)
        assert.equal(third, first)

        const fromOtherImpl = await loader('https://api.example.test', fetchB)
        assert.equal(calls, 2)
        assert.equal(fromOtherImpl, 'loaded:https://api.example.test')

        const fromOtherBase = await loader('https://other.example.test', fetchA)
        assert.equal(calls, 3)
        assert.equal(fromOtherBase, 'loaded:https://other.example.test')
    })

    it('isolates caches across separate loader instances', async () => {
        let callsA = 0
        let callsB = 0
        const loaderA = createCachedBuildFetch<string>(async () => {
            callsA += 1
            return 'a'
        })
        const loaderB = createCachedBuildFetch<string>(async () => {
            callsB += 1
            return 'b'
        })

        const sharedFetch = (async () => jsonResponse({})) as unknown as typeof fetch
        assert.equal(await loaderA('https://same.example', sharedFetch), 'a')
        assert.equal(await loaderB('https://same.example', sharedFetch), 'b')
        assert.equal(callsA, 1)
        assert.equal(callsB, 1)
    })

    it('returns null without calling fetchImpl or populating the cache for empty bases', async () => {
        let calls = 0
        const loader = createCachedBuildFetch<string>(async () => {
            calls += 1
            return 'value'
        })
        const stub = (async () => {
            calls += 1
            return jsonResponse({})
        }) as unknown as typeof fetch

        assert.equal(await loader('', stub), null)
        assert.equal(await loader('   ', stub), null)
        assert.equal(await loader('///', stub), null)
        assert.equal(calls, 0)
    })
})

describe('createCachedJsonListFetch', () => {
    function makeLoader(rejectOkFalse = false) {
        return createCachedJsonListFetch({
            path: '/api/items?limit=3',
            field: 'items',
            pageSize: 3,
            label: 'widget',
            fallback: 'the local list',
            listNoun: 'a widget list',
            itemNoun: 'an older widget',
            rejectOkFalse,
        })
    }

    it('requests JSON with AbortSignal.timeout(5_000) and caches results', async () => {
        assert.equal(BUILD_FETCH_TIMEOUT_MS, 5_000)
        const originalTimeout = AbortSignal.timeout
        const timeoutArgs: number[] = []
        let calls = 0
        let seenUrl = ''
        let seenInit: RequestInit | undefined

        AbortSignal.timeout = ((ms: number) => {
            timeoutArgs.push(ms)
            return originalTimeout.call(AbortSignal, ms)
        }) as typeof AbortSignal.timeout

        try {
            const loader = makeLoader()
            const stub = (async (input: string | URL | Request, init?: RequestInit) => {
                calls += 1
                seenUrl = String(input)
                seenInit = init
                return jsonResponse({ items: [{ id: 1 }, { id: 2 }] })
            }) as unknown as typeof fetch

            const [first, second] = await Promise.all([
                loader('https://api.example/', stub, () => {}),
                loader('https://api.example', stub, () => {}),
            ])

            assert.equal(calls, 1)
            assert.equal(seenUrl, 'https://api.example/api/items?limit=3')
            assert.deepEqual(seenInit?.headers, { accept: 'application/json' })
            assert.ok(seenInit?.signal instanceof AbortSignal)
            assert.deepEqual(timeoutArgs, [5_000])
            assert.deepEqual(first, [{ id: 1 }, { id: 2 }])
            assert.deepEqual(second, first)
        } finally {
            AbortSignal.timeout = originalTimeout
        }
    })

    it('honors rejectOkFalse when enabled and ignores ok=false when disabled', async () => {
        const lines: string[] = []
        const stub = (async () => jsonResponse({ ok: false, items: [{ id: 1 }] })) as unknown as typeof fetch

        const rejecting = makeLoader(true)
        assert.equal(await rejecting('https://api.example', stub, (line) => lines.push(line)), null)
        assert.deepEqual(lines, ['widget read answered ok=false; falling back to the local list'])

        const permissive = makeLoader(false)
        const permLines: string[] = []
        assert.deepEqual(
            await permissive('https://api.example', stub, (line) => permLines.push(line)),
            [{ id: 1 }],
        )
        assert.deepEqual(permLines, [])
    })

    it('logs a truncation warning only when a page reaches pageSize', async () => {
        const fullLines: string[] = []
        const fullStub = (async () => jsonResponse({ items: [1, 2, 3] })) as unknown as typeof fetch
        const fullLoader = makeLoader()
        assert.deepEqual(await fullLoader('https://full.example', fullStub, (line) => fullLines.push(line)), [1, 2, 3])
        assert.deepEqual(fullLines, ['widget page is full (3); an older widget may be missing'])

        const shortLines: string[] = []
        const shortStub = (async () => jsonResponse({ items: [1, 2] })) as unknown as typeof fetch
        assert.deepEqual(await fullLoader('https://short.example', shortStub, (line) => shortLines.push(line)), [1, 2])
        assert.deepEqual(shortLines, [])
    })

    it('returns null and logs exact reasons on HTTP error, bad shape, invalid JSON, and thrown errors', async () => {
        const loader = makeLoader()

        const httpLines: string[] = []
        const httpStub = (async () => new Response('down', { status: 503 })) as unknown as typeof fetch
        assert.equal(await loader('https://http.example', httpStub, (line) => httpLines.push(line)), null)
        assert.deepEqual(httpLines, ['widget read answered 503; falling back to the local list'])

        const shapeLines: string[] = []
        const shapeStub = (async () => jsonResponse({ items: 'nope' })) as unknown as typeof fetch
        assert.equal(await loader('https://shape.example', shapeStub, (line) => shapeLines.push(line)), null)
        assert.deepEqual(shapeLines, ['widget read did not answer a widget list; falling back to the local list'])

        const nullBodyLines: string[] = []
        const nullBodyStub = (async () => jsonResponse(null)) as unknown as typeof fetch
        assert.equal(await loader('https://null.example', nullBodyStub, (line) => nullBodyLines.push(line)), null)
        assert.deepEqual(nullBodyLines, ['widget read did not answer a widget list; falling back to the local list'])

        const errorLines: string[] = []
        const errorStub = (async () => {
            throw new Error('socket hang up')
        }) as unknown as typeof fetch
        assert.equal(await loader('https://err.example', errorStub, (line) => errorLines.push(line)), null)
        assert.deepEqual(errorLines, ['widget read failed (socket hang up); falling back to the local list'])

        const nonErrorLines: string[] = []
        const nonErrorStub = (async () => {
            throw 'raw failure'
        }) as unknown as typeof fetch
        assert.equal(await loader('https://nonerr.example', nonErrorStub, (line) => nonErrorLines.push(line)), null)
        assert.deepEqual(nonErrorLines, ['widget read failed (unknown error); falling back to the local list'])
    })
})
