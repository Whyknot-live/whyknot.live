import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    safeFetch,
    SafeFetchError,
    DEFAULT_MAX_REDIRECTS,
    type FetchFn,
    type LookupFn
} from '../utils/safe-fetch'
import scrapeRouter from '../routes/scrape'
import screenerRouter from '../routes/screener'

const PUBLIC_IP = '93.184.216.34'

function createLookup(overrides: Record<string, string[]> = {}): LookupFn {
    return async (hostname) => {
        const ips = overrides[hostname] ?? [PUBLIC_IP]
        return ips.map((address) => ({
            address,
            family: address.includes(':') ? 6 : 4
        }))
    }
}

function makeRedirectResponse(status: number, location: string | null, onCancel?: () => void): Response {
    const headers = new Headers()
    if (location !== null) {
        headers.set('location', location)
    }
    const body = new ReadableStream({
        start(controller) {
            controller.enqueue(new TextEncoder().encode('redirecting...'))
        },
        cancel() {
            onCancel?.()
        }
    })
    return new Response(body, { status, headers })
}

describe('safeFetch', () => {
    it('blocks 301, 302, 303, 307, and 308 redirects to private, loopback, and metadata targets', async () => {
        const redirectStatuses = [301, 302, 303, 307, 308]
        const blockedTargets = [
            'http://127.0.0.1/secret',
            'http://localhost/admin',
            'http://169.254.169.254/latest/meta-data/',
            'http://10.0.0.1/internal',
            'http://172.16.0.1/internal',
            'http://192.168.1.1/router',
            'http://[::1]/loopback',
            'http://[::ffff:127.0.0.1]/mapped'
        ]

        for (const status of redirectStatuses) {
            for (const target of blockedTargets) {
                const calledUrls: string[] = []
                let bodyCancelled = false

                const fetchImpl: FetchFn = async (input, init) => {
                    assert.strictEqual(init?.redirect, 'manual')
                    calledUrls.push(input)
                    return makeRedirectResponse(status, target, () => {
                        bodyCancelled = true
                    })
                }

                await assert.rejects(
                    () =>
                        safeFetch('https://public.example.com/start', {
                            fetchImpl,
                            lookupImpl: createLookup()
                        }),
                    (err: unknown) => {
                        assert.ok(err instanceof SafeFetchError, `Expected SafeFetchError for ${status} -> ${target}`)
                        assert.strictEqual(err.code, 'blocked_host', `Expected blocked_host for ${status} -> ${target}`)
                        return true
                    }
                )

                assert.deepStrictEqual(
                    calledUrls,
                    ['https://public.example.com/start'],
                    `Fetch must never connect to blocked target ${target}`
                )
                assert.strictEqual(bodyCancelled, true, `Expected intermediate ${status} body to be cancelled`)
            }
        }
    })

    it('blocks redirects to hostnames whose DNS resolves to a private IP', async () => {
        const calledUrls: string[] = []
        const fetchImpl: FetchFn = async (input) => {
            calledUrls.push(input)
            return makeRedirectResponse(302, 'https://rebind.example.com/internal')
        }

        await assert.rejects(
            () =>
                safeFetch('https://public.example.com/', {
                    fetchImpl,
                    lookupImpl: createLookup({
                        'public.example.com': [PUBLIC_IP],
                        'rebind.example.com': ['10.20.30.40']
                    })
                }),
            (err: unknown) => err instanceof SafeFetchError && err.code === 'blocked_host'
        )

        assert.deepStrictEqual(calledUrls, ['https://public.example.com'])
    })

    it('rejects non-HTTP(S) redirect schemes and missing/malformed Location headers', async () => {
        const badLocations: Array<string | null> = [
            'file:///etc/passwd',
            'ftp://files.example.com/pub',
            'gopher://127.0.0.1:6379/_INFO',
            'javascript:alert(1)',
            '',
            '   ',
            null,
            'http://[invalid-host'
        ]

        for (const location of badLocations) {
            const fetchImpl: FetchFn = async () => makeRedirectResponse(302, location)

            await assert.rejects(
                () =>
                    safeFetch('https://public.example.com/', {
                        fetchImpl,
                        lookupImpl: createLookup()
                    }),
                (err: unknown) => {
                    assert.ok(err instanceof SafeFetchError)
                    assert.strictEqual(err.code, 'invalid_redirect')
                    return true
                }
            )
        }
    })

    it('rejects self-referencing and multi-hop redirect loops', async () => {
        // Self-loop: A -> A
        await assert.rejects(
            () =>
                safeFetch('https://loop.example.com/a', {
                    fetchImpl: async () => makeRedirectResponse(302, 'https://loop.example.com/a'),
                    lookupImpl: createLookup()
                }),
            (err: unknown) => err instanceof SafeFetchError && err.code === 'redirect_loop'
        )

        // Multi-hop cycle: A -> B -> A
        const fetchCycle: FetchFn = async (url) => {
            if (url === 'https://loop.example.com/a') {
                return makeRedirectResponse(302, '/b')
            }
            return makeRedirectResponse(302, '/a')
        }

        await assert.rejects(
            () =>
                safeFetch('https://loop.example.com/a', {
                    fetchImpl: fetchCycle,
                    lookupImpl: createLookup()
                }),
            (err: unknown) => err instanceof SafeFetchError && err.code === 'redirect_loop'
        )
    })

    it('rejects redirect chains exceeding the maximum hop limit and allows chains at the limit', async () => {
        assert.strictEqual(DEFAULT_MAX_REDIRECTS, 5)

        // Chain of 6 redirects exceeds maxRedirects = 5
        const fetchTooMany: FetchFn = async (url) => {
            const hop = Number(new URL(url).pathname.slice(1) || '0')
            if (hop <= DEFAULT_MAX_REDIRECTS) {
                return makeRedirectResponse(302, `/${hop + 1}`)
            }
            return new Response('<html><title>Too far</title></html>', { status: 200 })
        }

        await assert.rejects(
            () =>
                safeFetch('https://chain.example.com/0', {
                    fetchImpl: fetchTooMany,
                    lookupImpl: createLookup()
                }),
            (err: unknown) => err instanceof SafeFetchError && err.code === 'too_many_redirects'
        )

        // Chain of exactly 5 redirects succeeds
        const fetchExact: FetchFn = async (url) => {
            const hop = Number(new URL(url).pathname.slice(1) || '0')
            if (hop < DEFAULT_MAX_REDIRECTS) {
                return makeRedirectResponse(302, `/${hop + 1}`)
            }
            return new Response('<html><title>Arrived</title></html>', {
                status: 200,
                headers: { 'content-type': 'text/html' }
            })
        }

        const result = await safeFetch('https://chain.example.com/0', {
            fetchImpl: fetchExact,
            lookupImpl: createLookup()
        })
        assert.strictEqual(result.response.status, 200)
        assert.strictEqual(result.redirectCount, DEFAULT_MAX_REDIRECTS)
        assert.strictEqual(result.finalUrl, `https://chain.example.com/${DEFAULT_MAX_REDIRECTS}`)
        assert.strictEqual(await result.response.text(), '<html><title>Arrived</title></html>')
    })

    it('follows valid public-to-public redirects including http->https, apex->www, and relative paths', async () => {
        const visited: string[] = []
        let cancelledCount = 0

        const fetchImpl: FetchFn = async (url, init) => {
            assert.strictEqual(init?.redirect, 'manual')
            visited.push(url)
            if (url === 'http://example.com') {
                return makeRedirectResponse(301, 'https://example.com/', () => {
                    cancelledCount += 1
                })
            }
            if (url === 'https://example.com') {
                return makeRedirectResponse(308, 'https://www.example.com/app/', () => {
                    cancelledCount += 1
                })
            }
            if (url === 'https://www.example.com/app/') {
                return makeRedirectResponse(302, './home', () => {
                    cancelledCount += 1
                })
            }
            return new Response('<html><title>Hello</title></html>', {
                status: 200,
                headers: { 'content-type': 'text/html; charset=utf-8' }
            })
        }

        const result = await safeFetch('http://example.com/', {
            fetchImpl,
            lookupImpl: createLookup()
        })

        assert.deepStrictEqual(visited, [
            'http://example.com',
            'https://example.com',
            'https://www.example.com/app/',
            'https://www.example.com/app/home'
        ])
        assert.strictEqual(cancelledCount, 3)
        assert.strictEqual(result.redirectCount, 3)
        assert.strictEqual(result.finalUrl, 'https://www.example.com/app/home')
        assert.strictEqual(result.response.status, 200)
        assert.strictEqual(await result.response.text(), '<html><title>Hello</title></html>')
    })

    it('enforces a single shared AbortController timeout across chained redirects', async () => {
        const signals = new Set<AbortSignal | null | undefined>()

        const fetchImpl: FetchFn = async (url, init) => {
            signals.add(init?.signal)
            // Delay each hop by 45ms; total budget is 70ms so hop 2 should time out.
            await new Promise<void>((resolve, reject) => {
                const t = setTimeout(resolve, 45)
                init?.signal?.addEventListener(
                    'abort',
                    () => {
                        clearTimeout(t)
                        const abortErr = new Error('Aborted')
                        abortErr.name = 'AbortError'
                        reject(abortErr)
                    },
                    { once: true }
                )
            })
            if (url === 'https://slow.example.com/1') {
                return makeRedirectResponse(302, '/2')
            }
            return new Response('<html>ok</html>', { status: 200 })
        }

        await assert.rejects(
            () =>
                safeFetch('https://slow.example.com/1', {
                    timeoutMs: 70,
                    fetchImpl,
                    lookupImpl: createLookup()
                }),
            (err: unknown) => err instanceof SafeFetchError && err.code === 'timeout'
        )

        // All hops must share the exact same AbortSignal instance.
        assert.strictEqual(signals.size, 1)
    })
})

describe('scrape and screener endpoints SSRF guard', () => {
    it('POST /scrape-preview returns 400 blocked_host for private/loopback targets', async () => {
        const res = await scrapeRouter.request('/scrape-preview', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url: 'http://127.0.0.1/secret' })
        })
        assert.strictEqual(res.status, 400)
        const json = (await res.json()) as { error: string }
        assert.strictEqual(json.error, 'blocked_host')
    })

    it('POST /screener/scan returns 400 blocked_host for private/loopback targets', async () => {
        const res = await screenerRouter.request('/screener/scan', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ url: 'http://169.254.169.254/latest/meta-data/' })
        })
        assert.strictEqual(res.status, 400)
        const json = (await res.json()) as { error: string }
        assert.strictEqual(json.error, 'blocked_host')
    })
})
