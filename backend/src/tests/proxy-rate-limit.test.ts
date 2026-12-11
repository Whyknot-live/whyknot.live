import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert'
import { Hono } from 'hono'
import { getClientAddress } from '../utils/request'
import { validateEnv } from '../utils/env'
import scrapeRouter from '../routes/scrape'
import adminRouter from '../routes/admin'

const VALID_BCRYPT_HASH = '$2b$12$iFkX5QS3bvpnV6Zvzlqwf.CUwi0VTPdHriNvwFj2CoP45bgBgUgjK'
const VALID_JWT_SECRET = 'test_admin_jwt_secret_at_least_32_characters_long'

const ENV_KEYS = [
    'TRUST_PROXY_FORWARDED',
    'TRUST_PROXY_HOPS',
    'TRUST_CLOUDFLARE_HEADER',
    'REDIS_URL',
    'USE_REDIS_RATE_LIMIT',
    'MONGODB_URI',
    'MONGODB_DB',
    'ADMIN_PASSWORD_HASH',
    'ADMIN_JWT_SECRET',
    'ADMIN_PASSWORD_PEPPER',
] as const

type EnvSnapshot = Record<string, string | undefined>

function snapshotEnv(): EnvSnapshot {
    const snap: EnvSnapshot = {}
    for (const key of ENV_KEYS) {
        snap[key] = process.env[key]
    }
    return snap
}

function restoreEnv(snap: EnvSnapshot) {
    for (const key of ENV_KEYS) {
        if (snap[key] === undefined) {
            delete process.env[key]
        } else {
            process.env[key] = snap[key]
        }
    }
}

function setMinimalValidEnv() {
    process.env.MONGODB_URI = 'mongodb://localhost:27017'
    process.env.MONGODB_DB = 'whyknot_test'
    process.env.ADMIN_PASSWORD_HASH = VALID_BCRYPT_HASH
    process.env.ADMIN_JWT_SECRET = VALID_JWT_SECRET
    delete process.env.ADMIN_PASSWORD_PEPPER
    delete process.env.REDIS_URL
    delete process.env.USE_REDIS_RATE_LIMIT
}

async function resolveIp(headers: Record<string, string>, remoteHostname?: string): Promise<string> {
    const app = new Hono()
    app.get('/ip', (c) => {
        if (remoteHostname) {
            Object.defineProperty(c.req.raw, 'remoteAddr', {
                value: { hostname: remoteHostname },
                configurable: true,
            })
        }
        return c.text(getClientAddress(c))
    })
    const res = await app.request('/ip', { headers })
    return res.text()
}

describe('getClientAddress', () => {
    let savedEnv: EnvSnapshot

    beforeEach(() => {
        savedEnv = snapshotEnv()
        delete process.env.TRUST_PROXY_FORWARDED
        delete process.env.TRUST_PROXY_HOPS
        delete process.env.TRUST_CLOUDFLARE_HEADER
    })

    afterEach(() => {
        restoreEnv(savedEnv)
    })

    it('ignores forwarded headers when TRUST_PROXY_FORWARDED is unset or 0', async () => {
        assert.strictEqual(
            await resolveIp({
                'CF-Connecting-IP': '203.0.113.1',
                'X-Forwarded-For': '198.51.100.10',
                'X-Real-IP': '198.51.100.11',
            }),
            'shared'
        )

        process.env.TRUST_PROXY_FORWARDED = '0'
        assert.strictEqual(
            await resolveIp(
                {
                    'CF-Connecting-IP': '203.0.113.1',
                    'X-Forwarded-For': '198.51.100.10',
                },
                '127.0.0.1'
            ),
            '127.0.0.1'
        )
    })

    it('ignores CF-Connecting-IP unless TRUST_CLOUDFLARE_HEADER=1', async () => {
        process.env.TRUST_PROXY_FORWARDED = '1'
        assert.strictEqual(
            await resolveIp({
                'CF-Connecting-IP': '203.0.113.99',
                'X-Forwarded-For': '198.51.100.10',
            }),
            '198.51.100.10'
        )

        process.env.TRUST_CLOUDFLARE_HEADER = '0'
        assert.strictEqual(
            await resolveIp({
                'CF-Connecting-IP': '203.0.113.99',
                'X-Forwarded-For': '198.51.100.10',
            }),
            '198.51.100.10'
        )
    })

    it('trusts valid CF-Connecting-IP when TRUST_PROXY_FORWARDED=1 and TRUST_CLOUDFLARE_HEADER=1', async () => {
        process.env.TRUST_PROXY_FORWARDED = '1'
        process.env.TRUST_CLOUDFLARE_HEADER = '1'

        assert.strictEqual(
            await resolveIp({
                'CF-Connecting-IP': '203.0.113.42',
                'X-Forwarded-For': '198.51.100.10',
            }),
            '203.0.113.42'
        )

        // Invalid CF-Connecting-IP is rejected and falls back to X-Forwarded-For
        assert.strictEqual(
            await resolveIp({
                'CF-Connecting-IP': 'not-an-ip',
                'X-Forwarded-For': '198.51.100.10',
            }),
            '198.51.100.10'
        )
    })

    it('selects the rightmost untrusted hop from X-Forwarded-For based on TRUST_PROXY_HOPS', async () => {
        process.env.TRUST_PROXY_FORWARDED = '1'

        // Default TRUST_PROXY_HOPS=1 ignores spoofed leftmost entries
        assert.strictEqual(
            await resolveIp({
                'X-Forwarded-For': '203.0.113.1, 198.51.100.20',
            }),
            '198.51.100.20'
        )

        // With TRUST_PROXY_HOPS=2 (e.g. client -> proxy1 -> proxy2)
        process.env.TRUST_PROXY_HOPS = '2'
        assert.strictEqual(
            await resolveIp({
                'X-Forwarded-For': '203.0.113.1, 198.51.100.20, 10.0.0.5',
            }),
            '198.51.100.20'
        )

        // Chain shorter than TRUST_PROXY_HOPS falls back safely
        assert.strictEqual(
            await resolveIp({
                'X-Forwarded-For': '198.51.100.20',
            }),
            'shared'
        )
    })

    it('validates IPv4 and IPv6 addresses and rejects malformed values', async () => {
        process.env.TRUST_PROXY_FORWARDED = '1'

        assert.strictEqual(
            await resolveIp({ 'X-Forwarded-For': '2001:db8::1' }),
            '2001:db8::1'
        )

        assert.strictEqual(
            await resolveIp({ 'X-Forwarded-For': '999.999.999.999' }),
            'shared'
        )

        assert.strictEqual(
            await resolveIp({ 'X-Forwarded-For': 'evil.example.com' }),
            'shared'
        )

        // When X-Forwarded-For is present but invalid, do not trust a spoofed X-Real-IP
        assert.strictEqual(
            await resolveIp({
                'X-Forwarded-For': 'unknown',
                'X-Real-IP': '203.0.113.7',
            }),
            'shared'
        )

        // Valid X-Real-IP is accepted when X-Forwarded-For is absent
        assert.strictEqual(
            await resolveIp({ 'X-Real-IP': '198.51.100.77' }),
            '198.51.100.77'
        )
    })
})

describe('validateEnv proxy configuration', () => {
    let savedEnv: EnvSnapshot

    beforeEach(() => {
        savedEnv = snapshotEnv()
        setMinimalValidEnv()
    })

    afterEach(() => {
        restoreEnv(savedEnv)
    })

    it('accepts valid TRUST_PROXY_HOPS and TRUST_CLOUDFLARE_HEADER values', () => {
        process.env.TRUST_PROXY_FORWARDED = '1'
        process.env.TRUST_PROXY_HOPS = '2'
        process.env.TRUST_CLOUDFLARE_HEADER = '1'

        const env = validateEnv()
        assert.strictEqual(env.TRUST_PROXY_FORWARDED, '1')
        assert.strictEqual(env.TRUST_PROXY_HOPS, '2')
        assert.strictEqual(env.TRUST_CLOUDFLARE_HEADER, '1')
    })

    it('rejects non-positive or non-integer TRUST_PROXY_HOPS', () => {
        process.env.TRUST_PROXY_HOPS = '0'
        assert.throws(() => validateEnv(), /Invalid environment variables/)

        process.env.TRUST_PROXY_HOPS = '-1'
        assert.throws(() => validateEnv(), /Invalid environment variables/)

        process.env.TRUST_PROXY_HOPS = 'abc'
        assert.throws(() => validateEnv(), /Invalid environment variables/)
    })

    it('rejects invalid TRUST_CLOUDFLARE_HEADER values', () => {
        process.env.TRUST_CLOUDFLARE_HEADER = 'true'
        assert.throws(() => validateEnv(), /Invalid environment variables/)
    })
})

describe('rate limit enforcement against header spoofing and without Redis', () => {
    let savedEnv: EnvSnapshot

    beforeEach(() => {
        savedEnv = snapshotEnv()
        setMinimalValidEnv()
        process.env.TRUST_PROXY_FORWARDED = '1'
        delete process.env.TRUST_PROXY_HOPS
        delete process.env.TRUST_CLOUDFLARE_HEADER
    })

    afterEach(() => {
        restoreEnv(savedEnv)
    })

    it('rate-limits POST /api/scrape-preview on requests 11 and 12 despite rotating CF-Connecting-IP', async () => {
        const app = new Hono()
        app.route('/api', scrapeRouter)

        const statuses: number[] = []
        for (let i = 1; i <= 12; i++) {
            const res = await app.request('/api/scrape-preview', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'CF-Connecting-IP': `203.0.113.${i}`,
                    'X-Forwarded-For': '198.51.100.10',
                },
                body: JSON.stringify({ url: 'http://127.0.0.1' }),
            })
            statuses.push(res.status)
        }

        assert.deepStrictEqual(statuses.slice(0, 10), Array(10).fill(400))
        assert.deepStrictEqual(statuses.slice(10), [429, 429])
    })

    it('rate-limits POST /api/scrape-preview on requests 11 and 12 despite rotating leftmost X-Forwarded-For', async () => {
        const app = new Hono()
        app.route('/api', scrapeRouter)

        const statuses: number[] = []
        for (let i = 1; i <= 12; i++) {
            const res = await app.request('/api/scrape-preview', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Forwarded-For': `203.0.113.${50 + i}, 198.51.100.20`,
                },
                body: JSON.stringify({ url: 'http://127.0.0.1' }),
            })
            statuses.push(res.status)
        }

        assert.deepStrictEqual(statuses.slice(0, 10), Array(10).fill(400))
        assert.deepStrictEqual(statuses.slice(10), [429, 429])
    })

    it('rate-limits POST /api/admin/login on requests 6 and 7 when Redis is unset', async () => {
        const app = new Hono()
        app.route('/api', adminRouter)

        const statuses: number[] = []
        let lastRemaining: string | null = null
        let lastLimit: string | null = null

        for (let i = 1; i <= 7; i++) {
            const res = await app.request('/api/admin/login', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Forwarded-For': '198.51.100.30',
                },
                body: JSON.stringify({ password: 'wrong-password-test' }),
            })
            statuses.push(res.status)
            lastLimit = res.headers.get('X-RateLimit-Limit')
            lastRemaining = res.headers.get('X-RateLimit-Remaining')
        }

        assert.deepStrictEqual(statuses.slice(0, 5), Array(5).fill(401))
        assert.deepStrictEqual(statuses.slice(5), [429, 429])
        assert.strictEqual(lastLimit, '5')
        assert.strictEqual(lastRemaining, '0')
    })
})
