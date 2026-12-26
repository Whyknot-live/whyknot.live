import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { FakeRedis } from './fixtures/fake-redis'

// The live server was down from 11 December because its Redis had vanished.
// These run the real server process; only MongoDB is a stand-in.

const root = join(__dirname, '../..')
const running: Array<{ process: ChildProcess }> = []
const redises: FakeRedis[] = []

async function freePort(): Promise<number> {
    const server = createServer()
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
    const { port } = server.address() as AddressInfo
    await new Promise((ok) => server.close(ok))
    return port
}

async function startServer(redisPort: number) {
    const port = await freePort()
    const child = spawn(process.execPath, ['--preload', './src/tests/fixtures/fake-mongo.mjs', 'src/index.ts'], {
        cwd: root,
        env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            NODE_ENV: 'production',
            PORT: String(port),
            MONGODB_URI: 'mongodb://127.0.0.1:1',
            MONGODB_DB: 'whyknot_test',
            ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
            ADMIN_JWT_SECRET: 'test-secret-test-secret-test-secret',
            REDIS_URL: `redis://127.0.0.1:${redisPort}`,
            USE_REDIS_RATE_LIMIT: '1',
        },
    })
    const server = {
        process: child,
        output: '',
        exited: false,
        redisLines: () => server.output.split('\n').filter((line) => /redis/i.test(line)),
        get: async (path: string) => {
            const began = Date.now()
            const res = await fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(10_000) })
            return { status: res.status, ms: Date.now() - began, headers: res.headers, body: await res.text() }
        },
        post: (path: string, body: unknown) =>
            fetch(`http://127.0.0.1:${port}${path}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                signal: AbortSignal.timeout(10_000),
            }).then((res) => res.status),
    }
    child.stdout!.on('data', (d) => { server.output += d })
    child.stderr!.on('data', (d) => { server.output += d })
    child.on('exit', () => { server.exited = true })
    running.push(server)
    await until(async () => (await server.get('/')).status === 200, 'the server answers')
    return server
}

async function until(check: () => Promise<boolean> | boolean, what: string, ms = 10_000) {
    const end = Date.now() + ms
    while (Date.now() < end) {
        if (await Promise.resolve().then(check).catch(() => false)) return
        await wait(50)
    }
    assert.fail(`never happened: ${what}`)
}

const redisState = async (server: Awaited<ReturnType<typeof startServer>>) =>
    JSON.parse((await server.get('/health')).body).checks.redis

afterEach(async () => {
    for (const { process: child } of running.splice(0)) child.kill('SIGKILL')
    for (const redis of redises.splice(0)) await redis.stop()
})

describe('Redis is missing when the server starts', () => {
    it('keeps running, stays healthy for the host, and says so once', { timeout: 40_000 }, async () => {
        const server = await startServer(await freePort())
        // Today's code gives up and exits after about 12 seconds.
        for (let i = 0; i < 16; i++) {
            assert.equal(server.exited, false, 'the server stopped')
            const res = await server.get('/api/none')
            assert.ok(res.ms < 1000, `a request took ${res.ms} ms`)
            await wait(1000)
        }
        const health = await server.get('/health')
        assert.equal(health.status, 200)
        assert.deepEqual(
            { ...JSON.parse(health.body), checks: { ...JSON.parse(health.body).checks, timestamp: '' } },
            { ok: true, status: 'degraded', checks: { mongodb: true, indexes: 0, redis: 'down (limits in memory)', timestamp: '' } },
        )
        assert.equal(server.redisLines().length, 1, server.redisLines().join('\n'))
    })

    it('still limits every route that had a limit', { timeout: 40_000 }, async () => {
        const server = await startServer(await freePort())
        const cases: Array<[string, unknown, number]> = [
            ['/api/admin/login', { password: 'wrong' }, 5],
            ['/api/waitlist', { email: 'a@example.com' }, 10],
            ['/api/newsletter/subscribe', { email: 'a@example.com', source: 'footer' }, 10],
            ['/api/claim/check', { claimId: 'x' }, 10],
            ['/api/sponsor/event', { slot: 'launch-boost', kind: 'click' }, 30],
        ]
        for (const [path, body, allowed] of cases) {
            for (let i = 0; i < allowed; i++) assert.notEqual(await server.post(path, body), 429, `${path} call ${i + 1}`)
            assert.equal(await server.post(path, body), 429, `${path} call ${allowed + 1}`)
        }
    })
})

describe('Redis dies while the server runs', () => {
    it('carries on in memory, then goes back to Redis when it returns', { timeout: 40_000 }, async () => {
        const redis = await new FakeRedis().start()
        redises.push(redis)
        const server = await startServer(redis.port)
        await until(() => server.get('/api/none').then(() => redis.counts.size > 0), 'the count is kept in Redis')

        const { port } = redis
        await redis.stop()
        for (let i = 0; i < 5; i++) {
            const res = await server.get('/api/none')
            assert.equal(res.status, 404)
            assert.ok(res.ms < 1000, `took ${res.ms} ms`)
            assert.ok(res.headers.get('x-ratelimit-remaining'), 'still limited')
        }
        assert.equal((await server.get('/health')).status, 200)
        assert.equal(await redisState(server), 'down (limits in memory)')

        redis.counts.clear()
        await redis.start(port)
        await until(async () => (await redisState(server)) === 'up', 'Redis is used again', 15_000)
        await server.get('/api/none')
        assert.ok(redis.counts.size > 0, 'counts are in Redis again')
        assert.equal(server.exited, false)
        // up, down, up
        assert.equal(server.redisLines().length, 3, server.redisLines().join('\n'))
    })
})

describe('Redis takes the connection and never answers', () => {
    it('does not hold a request when it hangs from the start', { timeout: 40_000 }, async () => {
        const redis = await new FakeRedis().start()
        redises.push(redis)
        redis.hang = true
        const server = await startServer(redis.port)
        for (let i = 0; i < 5; i++) {
            const res = await server.get('/api/none')
            assert.equal(res.status, 404)
            assert.ok(res.ms < 1000, `took ${res.ms} ms`)
        }
        assert.equal((await server.get('/health')).status, 200)
    })

    it('waits a moment once, not on every request, when it hangs midway', { timeout: 40_000 }, async () => {
        const redis = await new FakeRedis().start()
        redises.push(redis)
        const server = await startServer(redis.port)
        await until(() => server.get('/api/none').then(() => redis.counts.size > 0), 'the count is kept in Redis')
        redis.hang = true
        const first = await server.get('/api/none')
        assert.equal(first.status, 404)
        assert.ok(first.ms < 1000, `took ${first.ms} ms`)
        for (let i = 0; i < 5; i++) {
            const res = await server.get('/api/none')
            assert.ok(res.ms < 200, `took ${res.ms} ms`)
        }
        assert.equal((await server.get('/health')).status, 200)
    })
})
