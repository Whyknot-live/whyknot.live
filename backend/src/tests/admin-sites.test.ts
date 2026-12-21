import { describe, it } from 'node:test'
import assert from 'node:assert'
import { sign } from 'hono/jwt'
import { createAdminSitesRouter, type AdminSitesDb } from '../routes/admin-sites'

const FIXTURES = {
    MONGODB_URI: 'mongodb://127.0.0.1:1',
    MONGODB_DB: 'whyknot_admin_sites_fixture',
    ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    ADMIN_JWT_SECRET: 'fixture-only-secret-at-least-32-characters',
}

async function withFixtures(run: () => Promise<void>): Promise<void> {
    const saved = new Map(Object.keys(FIXTURES).map((key) => [key, process.env[key]]))
    Object.assign(process.env, FIXTURES)
    try {
        await run()
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    }
}

async function adminCookie(): Promise<string> {
    const token = await sign(
        { sub: 'admin', exp: Math.floor(Date.now() / 1000) + 600 },
        process.env.ADMIN_JWT_SECRET as string,
    )
    return `adminToken=${token}`
}

function fakeDb(matchedCount: number, seen: Array<{ filter: unknown; update: unknown }> = []): AdminSitesDb {
    return {
        collection: () => ({
            updateOne: async (filter, update) => {
                seen.push({ filter, update })
                return { matchedCount }
            },
        }),
    }
}

describe('admin site review', () => {
    it('flips the review gate on the stored row and nothing else', async () => {
        await withFixtures(async () => {
            const seen: Array<{ filter: unknown; update: unknown }> = []
            const router = createAdminSitesRouter({ db: async () => fakeDb(1, seen) })
            const response = await router.request('/admin/sites/linear.app/review', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await adminCookie() },
                body: JSON.stringify({ reviewed: true }),
            })
            assert.strictEqual(response.status, 200)
            assert.deepStrictEqual(await response.json(), { ok: true, host: 'linear.app', reviewed: true })
            assert.deepStrictEqual(seen[0].filter, { host: 'linear.app' })
            const set = (seen[0].update as { $set: Record<string, unknown> }).$set
            assert.strictEqual(set.reviewed, true)
            assert.ok(set.reviewedAt instanceof Date)
            // The gate is the only field this route may touch.
            assert.deepStrictEqual(Object.keys(set).sort(), ['reviewed', 'reviewedAt'])
        })
    })

    it('can take a review back, and clears its day', async () => {
        await withFixtures(async () => {
            const seen: Array<{ filter: unknown; update: unknown }> = []
            const router = createAdminSitesRouter({ db: async () => fakeDb(1, seen) })
            const response = await router.request('/admin/sites/linear.app/review', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await adminCookie() },
                body: JSON.stringify({ reviewed: false }),
            })
            assert.strictEqual(response.status, 200)
            const set = (seen[0].update as { $set: Record<string, unknown> }).$set
            assert.strictEqual(set.reviewed, false)
            assert.strictEqual(set.reviewedAt, null)
        })
    })

    it('404s a host that is not in the store', async () => {
        await withFixtures(async () => {
            const router = createAdminSitesRouter({ db: async () => fakeDb(0) })
            const response = await router.request('/admin/sites/missing.example/review', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await adminCookie() },
                body: JSON.stringify({ reviewed: true }),
            })
            assert.strictEqual(response.status, 404)
        })
    })

    it('refuses an unauthenticated request and a non-boolean body', async () => {
        await withFixtures(async () => {
            const router = createAdminSitesRouter({ db: async () => fakeDb(1) })
            const unauthorised = await router.request('/admin/sites/linear.app/review', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ reviewed: true }),
            })
            assert.strictEqual(unauthorised.status, 401)

            const invalid = await router.request('/admin/sites/linear.app/review', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: 'https://whyknot.live', cookie: await adminCookie() },
                body: JSON.stringify({ reviewed: 'yes' }),
            })
            assert.strictEqual(invalid.status, 400)
        })
    })
})
