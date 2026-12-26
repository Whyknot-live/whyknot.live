import { afterEach, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
    cacheDelete,
    cacheExists,
    cacheGet,
    cacheSet,
    checkRedisHealth,
    countInRedis,
    disconnectRedis,
    getRedisClient,
    redisStatus,
    resetRedisStateForTests,
    sessionDelete,
    sessionGet,
    sessionSet,
    setRedisClientFactoryForTests,
    startRedis,
    type RedisClientFactory
} from '../utils/redis'

type PinnedRedisClient = ReturnType<typeof getRedisClient>
type RedisClientOptions = Parameters<RedisClientFactory>[0]

interface FakeRedisClient {
    isOpen: boolean
    listeners: Map<string, Array<(...args: unknown[]) => void>>
    store: Map<string, string>
    setExCalls: Array<{ key: string; ttl: number; value: string }>
    delCalls: string[]
    expireCalls: Array<{ key: string; ttl: number }>
    multiIncrKeys: string[]
    multiTtlKeys: string[]
    multiExecResult: [number, number]
    connectCalls: number
    destroyCalls: number
    pingCalls: number
    onConnect?: () => Promise<void>
    onExec?: () => Promise<[number, number]>
    onPing?: () => Promise<string>
    on: (event: string, listener: (...args: unknown[]) => void) => FakeRedisClient
    connect: () => Promise<FakeRedisClient>
    destroy: () => void
    multi: () => {
        incr: (key: string) => unknown
        ttl: (key: string) => unknown
        exec: () => Promise<[number, number]>
    }
    expire: (key: string, ttl: number) => Promise<number>
    setEx: (key: string, ttl: number, value: string) => Promise<string>
    get: (key: string) => Promise<string | null>
    del: (key: string) => Promise<number>
    exists: (key: string) => Promise<number>
    ping: () => Promise<string>
}

function createFakeRedisClient(overrides: {
    onConnect?: () => Promise<void>
    onExec?: () => Promise<[number, number]>
    onPing?: () => Promise<string>
    multiExecResult?: [number, number]
} = {}): FakeRedisClient {
    const client: FakeRedisClient = {
        isOpen: false,
        listeners: new Map(),
        store: new Map(),
        setExCalls: [],
        delCalls: [],
        expireCalls: [],
        multiIncrKeys: [],
        multiTtlKeys: [],
        multiExecResult: overrides.multiExecResult ?? [1, -1],
        connectCalls: 0,
        destroyCalls: 0,
        pingCalls: 0,
        onConnect: overrides.onConnect,
        onExec: overrides.onExec,
        onPing: overrides.onPing,
        on(event, listener) {
            const list = client.listeners.get(event) ?? []
            list.push(listener)
            client.listeners.set(event, list)
            return client
        },
        async connect() {
            client.connectCalls++
            if (client.onConnect) await client.onConnect()
            client.isOpen = true
            return client
        },
        destroy() {
            client.destroyCalls++
            client.isOpen = false
        },
        multi() {
            const pipeline = {
                incr(key: string) {
                    client.multiIncrKeys.push(key)
                    return pipeline
                },
                ttl(key: string) {
                    client.multiTtlKeys.push(key)
                    return pipeline
                },
                async exec() {
                    if (client.onExec) return client.onExec()
                    return client.multiExecResult
                }
            }
            return pipeline
        },
        async expire(key, ttl) {
            client.expireCalls.push({ key, ttl })
            return 1
        },
        async setEx(key, ttl, value) {
            client.setExCalls.push({ key, ttl, value })
            client.store.set(key, value)
            return 'OK'
        },
        async get(key) {
            return client.store.get(key) ?? null
        },
        async del(key) {
            client.delCalls.push(key)
            return client.store.delete(key) ? 1 : 0
        },
        async exists(key) {
            return client.store.has(key) ? 1 : 0
        },
        async ping() {
            client.pingCalls++
            if (client.onPing) return client.onPing()
            return 'PONG'
        }
    }
    return client
}

function asPinnedClient(fake: FakeRedisClient): PinnedRedisClient {
    return fake as unknown as PinnedRedisClient
}

async function until(check: () => boolean, ms = 1000): Promise<void> {
    const end = Date.now() + ms
    while (!check()) {
        if (Date.now() >= end) assert.fail('condition was not met')
        await new Promise((resolve) => setTimeout(resolve, 2))
    }
}

async function startFake(fake: FakeRedisClient, url = 'redis://127.0.0.1:6379'): Promise<PinnedRedisClient> {
    setRedisClientFactoryForTests(() => asPinnedClient(fake))
    startRedis(url)
    await until(() => redisStatus() === 'up')
    return asPinnedClient(fake)
}

let originalRedisUrl: string | undefined

beforeEach(() => {
    originalRedisUrl = process.env.REDIS_URL
    delete process.env.REDIS_URL
    resetRedisStateForTests()
})

afterEach(() => {
    resetRedisStateForTests()
    if (originalRedisUrl === undefined) {
        delete process.env.REDIS_URL
    } else {
        process.env.REDIS_URL = originalRedisUrl
    }
})

describe('redis utility', () => {
    describe('background startup', () => {
        it('is off until configured', () => {
            assert.equal(redisStatus(), 'off')
            assert.throws(() => getRedisClient(), { message: 'Redis is not connected' })
        })

        it('pins RESP2, disables the offline queue and registers error/end listeners', async () => {
            const fake = createFakeRedisClient()
            let capturedOptions: RedisClientOptions | undefined
            setRedisClientFactoryForTests((options) => {
                capturedOptions = options
                return asPinnedClient(fake)
            })

            startRedis('redis://env-host:6379')
            await until(() => redisStatus() === 'up')

            assert.ok(capturedOptions)
            assert.equal(capturedOptions.url, 'redis://env-host:6379')
            assert.equal(capturedOptions.RESP, 2)
            assert.equal(capturedOptions.disableOfflineQueue, true)
            assert.equal(capturedOptions.socket?.connectTimeout, 5000)
            assert.equal(capturedOptions.socket?.reconnectStrategy, false)
            assert.equal(fake.connectCalls, 1)
            assert.equal(fake.listeners.has('error'), true)
            assert.equal(fake.listeners.has('end'), true)
        })

        it('coalesces repeated starts while a connection is in progress', async () => {
            let factoryCalls = 0
            let releaseConnect: (() => void) | undefined
            const connectGate = new Promise<void>((resolve) => { releaseConnect = resolve })
            const fake = createFakeRedisClient({ onConnect: async () => { await connectGate } })

            setRedisClientFactoryForTests(() => {
                factoryCalls++
                return asPinnedClient(fake)
            })
            startRedis('redis://127.0.0.1:6379')
            startRedis('redis://127.0.0.1:6379')

            assert.equal(factoryCalls, 1)
            releaseConnect?.()
            await until(() => redisStatus() === 'up')
            assert.equal(fake.connectCalls, 1)
        })

        it('drops a failed startup without throwing or exposing a client', async () => {
            const fake = createFakeRedisClient({
                onConnect: async () => { throw new Error('ECONNREFUSED') }
            })
            setRedisClientFactoryForTests(() => asPinnedClient(fake))

            startRedis('redis://127.0.0.1:6379')
            await until(() => fake.connectCalls === 1)
            assert.equal(redisStatus(), 'down')
            assert.equal(await countInRedis('ip:1', 60), null)
            assert.equal(await checkRedisHealth(), false)
        })

        it('drops a connected client when an error event arrives', async () => {
            const fake = createFakeRedisClient()
            await startFake(fake)

            fake.listeners.get('error')?.forEach((fn) => fn(new Error('ECONNRESET')))
            assert.equal(redisStatus(), 'down')
            assert.equal(fake.destroyCalls, 1)
            assert.throws(() => getRedisClient(), { message: 'Redis is not connected' })
        })
    })

    describe('disconnectRedis', () => {
        it('destroys the client, clears configuration and no-ops when repeated', async () => {
            await disconnectRedis()
            const fake = createFakeRedisClient()
            await startFake(fake)

            await disconnectRedis()
            assert.equal(fake.destroyCalls, 1)
            assert.equal(fake.isOpen, false)
            assert.equal(redisStatus(), 'off')
            assert.throws(() => getRedisClient(), { message: 'Redis is not connected' })

            await disconnectRedis()
            assert.equal(fake.destroyCalls, 1)
        })
    })

    describe('countInRedis', () => {
        it('sets a missing TTL and returns the raw count and reset instant', async () => {
            const fake = createFakeRedisClient({ multiExecResult: [1, -1] })
            await startFake(fake)

            const before = Date.now()
            const result = await countInRedis('ip:1.2.3.4', 60)
            const after = Date.now()

            assert.deepEqual(fake.multiIncrKeys, ['rl:ip:1.2.3.4'])
            assert.deepEqual(fake.multiTtlKeys, ['rl:ip:1.2.3.4'])
            assert.deepEqual(fake.expireCalls, [{ key: 'rl:ip:1.2.3.4', ttl: 60 }])
            assert.equal(result?.count, 1)
            assert.ok(result && result.resetAt >= before + 60_000 && result.resetAt <= after + 60_000)
        })

        it('recovers a missing TTL even when the count is above one', async () => {
            const fake = createFakeRedisClient({ multiExecResult: [3, -1] })
            await startFake(fake)

            const result = await countInRedis('ip:5.6.7.8', 120)
            assert.equal(result?.count, 3)
            assert.deepEqual(fake.expireCalls, [{ key: 'rl:ip:5.6.7.8', ttl: 120 }])
        })

        it('skips expire when TTL is positive', async () => {
            const fake = createFakeRedisClient({ multiExecResult: [11, 42] })
            await startFake(fake)

            const before = Date.now()
            const result = await countInRedis('user:99', 60)
            const after = Date.now()
            assert.equal(result?.count, 11)
            assert.deepEqual(fake.expireCalls, [])
            assert.ok(result && result.resetAt >= before + 42_000 && result.resetAt <= after + 42_000)
        })

        it('returns null and drops the client when a command fails', async () => {
            const fake = createFakeRedisClient({
                onExec: async () => { throw new Error('command failed') }
            })
            await startFake(fake)

            assert.equal(await countInRedis('ip:failure', 60), null)
            assert.equal(redisStatus(), 'down')
            assert.equal(fake.destroyCalls, 1)
        })
    })

    describe('cache helpers', () => {
        it('sets, gets, checks existence, and deletes values with c: prefix and default/custom TTL', async () => {
            const fake = createFakeRedisClient()
            await startFake(fake)

            assert.equal(await cacheGet('missing'), null)
            assert.equal(await cacheExists('missing'), false)

            await cacheSet('alpha', 'value-1')
            await cacheSet('beta', 'value-2', 45)

            assert.deepEqual(fake.setExCalls, [
                { key: 'c:alpha', ttl: 300, value: 'value-1' },
                { key: 'c:beta', ttl: 45, value: 'value-2' }
            ])
            assert.equal(await cacheGet('alpha'), 'value-1')
            assert.equal(await cacheExists('alpha'), true)

            await cacheDelete('alpha')
            assert.deepEqual(fake.delCalls, ['c:alpha'])
            assert.equal(await cacheExists('alpha'), false)
            assert.equal(await cacheGet('alpha'), null)
        })
    })

    describe('session helpers', () => {
        it('stores, retrieves, deletes sessions and returns null on malformed JSON', async () => {
            const fake = createFakeRedisClient()
            await startFake(fake)

            assert.equal(await sessionGet('unknown'), null)

            await sessionSet('sess-1', { userId: 'u1', role: 'maker' })
            await sessionSet('sess-2', { userId: 'u2' }, 900)

            assert.deepEqual(fake.setExCalls, [
                { key: 's:sess-1', ttl: 3600, value: JSON.stringify({ userId: 'u1', role: 'maker' }) },
                { key: 's:sess-2', ttl: 900, value: JSON.stringify({ userId: 'u2' }) }
            ])
            assert.deepEqual(await sessionGet('sess-1'), { userId: 'u1', role: 'maker' })

            fake.store.set('s:corrupt', '{not-valid-json')
            assert.equal(await sessionGet('corrupt'), null)

            await sessionDelete('sess-1')
            assert.deepEqual(fake.delCalls, ['s:sess-1'])
            assert.equal(await sessionGet('sess-1'), null)
        })
    })

    describe('checkRedisHealth', () => {
        it('returns false without a client or when the client has closed', async () => {
            assert.equal(await checkRedisHealth(), false)
            const fake = createFakeRedisClient()
            await startFake(fake)
            fake.isOpen = false

            assert.equal(await checkRedisHealth(), false)
            assert.equal(fake.pingCalls, 0)
            assert.equal(redisStatus(), 'down')
        })

        it('returns true when ping succeeds', async () => {
            const fake = createFakeRedisClient()
            await startFake(fake)

            assert.equal(await checkRedisHealth(), true)
            assert.equal(fake.pingCalls, 1)
        })

        it('returns false and drops the client when ping throws', async () => {
            const fake = createFakeRedisClient({
                onPing: async () => { throw new Error('ECONNRESET') }
            })
            await startFake(fake)

            assert.equal(await checkRedisHealth(), false)
            assert.equal(fake.pingCalls, 1)
            assert.equal(redisStatus(), 'down')
        })
    })
})
