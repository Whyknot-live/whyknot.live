import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    BUILD_FETCH_TIMEOUT_MS,
    createCachedBuildFetcher,
    loadJsonArrayPage,
    normalizeApiBase,
    type JsonArrayMessages,
} from './build-fetch'

function messages(): JsonArrayMessages {
    return {
        httpError: (status) => `test read answered ${status}`,
        okFalse: 'test read answered ok=false',
        invalidBody: 'test read did not answer a list',
        pageFull: (pageSize) => `test page is full (${pageSize})`,
        requestFailed: (reason) => `test read failed (${reason})`,
    }
}

describe('normalizeApiBase', () => {
    it('trims surrounding whitespace and strips trailing slashes', () => {
        assert.strictEqual(normalizeApiBase('  https://api.example.test///  '), 'https://api.example.test')
        assert.strictEqual(normalizeApiBase('https://api.example.test/'), 'https://api.example.test')
        assert.strictEqual(normalizeApiBase('https://api.example.test'), 'https://api.example.test')
    })

    it('returns an empty string for blank or slash-only input', () => {
        assert.strictEqual(normalizeApiBase(''), '')
        assert.strictEqual(normalizeApiBase('   '), '')
        assert.strictEqual(normalizeApiBase('///'), '')
    })
})

describe('createCachedBuildFetcher', () => {
    it('returns null without calling the loader when the base URL is empty', async () => {
        let calls = 0
        const fetcher = createCachedBuildFetcher(async () => {
            calls += 1
            return ['row']
        })
        assert.strictEqual(await fetcher('   '), null)
        assert.strictEqual(calls, 0)
    })

    it('deduplicates concurrent and repeated calls across trailing-slash variants', async () => {
        let calls = 0
        const fetcher = createCachedBuildFetcher(async (base) => {
            calls += 1
            return [base]
        })
        const stub = (async () => new Response('{}')) as unknown as typeof fetch

        const results = await Promise.all([
            fetcher('https://api.example.test', stub),
            fetcher('https://api.example.test/', stub),
            fetcher('  https://api.example.test///  ', stub),
        ])
        assert.strictEqual(calls, 1)
        assert.deepStrictEqual(results, [
            ['https://api.example.test'],
            ['https://api.example.test'],
            ['https://api.example.test'],
        ])
    })

    it('isolates cached promises by fetchImpl identity, base URL, and fetcher instance', async () => {
        let callsA = 0
        let callsB = 0
        const fetcherA = createCachedBuildFetcher(async (base) => {
            callsA += 1
            return [`A:${base}:${callsA}`]
        })
        const fetcherB = createCachedBuildFetcher(async (base) => {
            callsB += 1
            return [`B:${base}:${callsB}`]
        })

        const implOne = (async () => new Response('{}')) as unknown as typeof fetch
        const implTwo = (async () => new Response('{}')) as unknown as typeof fetch

        const resA1 = await fetcherA('https://one.example', implOne)
        const resA2 = await fetcherA('https://one.example', implTwo)
        const resA3 = await fetcherA('https://two.example', implOne)
        const resB1 = await fetcherB('https://one.example', implOne)

        assert.strictEqual(callsA, 3)
        assert.strictEqual(callsB, 1)
        assert.deepStrictEqual(resA1, ['A:https://one.example:1'])
        assert.deepStrictEqual(resA2, ['A:https://one.example:2'])
        assert.deepStrictEqual(resA3, ['A:https://two.example:3'])
        assert.deepStrictEqual(resB1, ['B:https://one.example:1'])
    })

    it('uses the configured default logger when none is passed and respects a caller logger', async () => {
        const defaultLines: string[] = []
        const customLines: string[] = []
        const fetcher = createCachedBuildFetcher(
            async (_base, _fetchImpl, log) => {
                log('fallback')
                return null
            },
            (line) => defaultLines.push(line)
        )
        const implOne = (async () => new Response('{}')) as unknown as typeof fetch
        const implTwo = (async () => new Response('{}')) as unknown as typeof fetch

        await fetcher('https://default-log.example', implOne)
        await fetcher('https://custom-log.example', implTwo, (line) => customLines.push(line))

        assert.deepStrictEqual(defaultLines, ['fallback'])
        assert.deepStrictEqual(customLines, ['fallback'])
    })
})

describe('loadJsonArrayPage', () => {
    it('exports a 5_000ms build fetch timeout', () => {
        assert.strictEqual(BUILD_FETCH_TIMEOUT_MS, 5_000)
    })

    it('sends accept header and an AbortSignal timeout and returns the array field', async () => {
        let seenUrl = ''
        let seenInit: RequestInit | undefined
        const lines: string[] = []
        const stub = (async (input: string | URL | Request, init?: RequestInit) => {
            seenUrl = String(input)
            seenInit = init
            return new Response(JSON.stringify({ items: [{ id: 1 }] }), { status: 200 })
        }) as unknown as typeof fetch

        const rows = await loadJsonArrayPage('https://api.example.test', stub, (line) => lines.push(line), {
            path: '/api/items',
            field: 'items',
            pageSize: 10,
            messages: messages(),
        })

        assert.strictEqual(seenUrl, 'https://api.example.test/api/items?limit=10')
        assert.deepStrictEqual(seenInit?.headers, { accept: 'application/json' })
        assert.ok(seenInit?.signal instanceof AbortSignal)
        assert.deepStrictEqual(rows, [{ id: 1 }])
        assert.deepStrictEqual(lines, [])
    })

    it('announces truncation when the returned page reaches pageSize', async () => {
        const lines: string[] = []
        const stub = (async () =>
            new Response(JSON.stringify({ items: [1, 2, 3] }), { status: 200 })) as unknown as typeof fetch

        const rows = await loadJsonArrayPage('https://api.example.test', stub, (line) => lines.push(line), {
            path: '/api/items',
            field: 'items',
            pageSize: 3,
            messages: messages(),
        })

        assert.deepStrictEqual(rows, [1, 2, 3])
        assert.deepStrictEqual(lines, ['test page is full (3)'])
    })

    it('enforces body.ok === false only when rejectOkFalse is enabled', async () => {
        const stub = (async () =>
            new Response(JSON.stringify({ ok: false, items: [] }), { status: 200 })) as unknown as typeof fetch

        const rejectedLines: string[] = []
        const rejected = await loadJsonArrayPage(
            'https://api.example.test',
            stub,
            (line) => rejectedLines.push(line),
            {
                path: '/api/items',
                field: 'items',
                pageSize: 10,
                rejectOkFalse: true,
                messages: messages(),
            }
        )
        assert.strictEqual(rejected, null)
        assert.deepStrictEqual(rejectedLines, ['test read answered ok=false'])

        const allowedLines: string[] = []
        const allowed = await loadJsonArrayPage(
            'https://api.example.test',
            stub,
            (line) => allowedLines.push(line),
            {
                path: '/api/items',
                field: 'items',
                pageSize: 10,
                messages: messages(),
            }
        )
        assert.deepStrictEqual(allowed, [])
        assert.deepStrictEqual(allowedLines, [])
    })

    it('logs caller-specific messages and returns null on HTTP, shape, and network errors', async () => {
        const httpLines: string[] = []
        const httpStub = (async () => new Response('fail', { status: 503 })) as unknown as typeof fetch
        assert.strictEqual(
            await loadJsonArrayPage('https://api.example.test', httpStub, (line) => httpLines.push(line), {
                path: '/api/items',
                field: 'items',
                pageSize: 10,
                messages: messages(),
            }),
            null
        )
        assert.deepStrictEqual(httpLines, ['test read answered 503'])

        const nullBodyLines: string[] = []
        const nullBodyStub = (async () => new Response('null', { status: 200 })) as unknown as typeof fetch
        assert.strictEqual(
            await loadJsonArrayPage('https://api.example.test', nullBodyStub, (line) => nullBodyLines.push(line), {
                path: '/api/items',
                field: 'items',
                pageSize: 10,
                messages: messages(),
            }),
            null
        )
        assert.deepStrictEqual(nullBodyLines, ['test read did not answer a list'])

        const errLines: string[] = []
        const errStub = (async () => {
            throw new Error('ECONNREFUSED')
        }) as unknown as typeof fetch
        assert.strictEqual(
            await loadJsonArrayPage('https://api.example.test', errStub, (line) => errLines.push(line), {
                path: '/api/items',
                field: 'items',
                pageSize: 10,
                messages: messages(),
            }),
            null
        )
        assert.deepStrictEqual(errLines, ['test read failed (ECONNREFUSED)'])

        const nonErrorLines: string[] = []
        const nonErrorStub = (async () => {
            throw 'socket hung up'
        }) as unknown as typeof fetch
        assert.strictEqual(
            await loadJsonArrayPage('https://api.example.test', nonErrorStub, (line) => nonErrorLines.push(line), {
                path: '/api/items',
                field: 'items',
                pageSize: 10,
                messages: messages(),
            }),
            null
        )
        assert.deepStrictEqual(nonErrorLines, ['test read failed (unknown error)'])
    })
})
