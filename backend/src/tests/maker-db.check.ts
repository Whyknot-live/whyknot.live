/**
 * The claims the stand-in store cannot prove, because it enforces its own rules: the unique
 * indexes, and two writes at the same moment. Run against a throwaway MongoDB only:
 *
 *   MAKER_TEST_MONGODB_URI=mongodb://127.0.0.1:27017 bun run test:db
 *
 * Not part of `bun test`: the name keeps it out, and it fails loudly without a database.
 */
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert'
import { MongoClient, type Db } from 'mongodb'
import { createMakerAuthRouter, type MakerAuthDeps } from '../routes/maker-auth'
import { ensureMakerIndexes, ownRowFilter } from '../utils/maker-handle'
import { visitorKey, withinDailyCaps } from '../utils/maker-limits'

const uri = process.env.MAKER_TEST_MONGODB_URI

describe('maker accounts on a real database', () => {
    let client: MongoClient
    let db: Db
    before(async () => {
        assert.ok(uri, 'MAKER_TEST_MONGODB_URI is not set')
        client = await new MongoClient(uri).connect()
        db = client.db(`maker_check_${Date.now()}`)
        assert.strictEqual(await ensureMakerIndexes(db as never), true)
    })
    after(async () => {
        await db?.dropDatabase()
        await client?.close()
    })

    const maker = (over: Record<string, unknown>) => ({ makerId: 'a', normalizedHandle: 'a', email: 'a@example.com', ...over })

    it('keeps one account per handle, email and id', async () => {
        await db.collection('makers').insertOne(maker({}))
        for (const clash of [{ makerId: 'b', email: 'b@example.com' }, { makerId: 'b', normalizedHandle: 'b' }, { normalizedHandle: 'b', email: 'b@example.com' }]) {
            await assert.rejects(db.collection('makers').insertOne(maker(clash)), { code: 11000 })
        }
    })

    it('gives one handle to one of two sign-ins that arrive at the same moment', async () => {
        const links: string[] = []
        const auth = createMakerAuthRouter({
            db: async () => db,
            secret: () => 'maker_db_check_secret_at_least_32_chars',
            sendMagicLink: async (_to: string, url: string) => {
                links.push(url)
                return { ok: true }
            },
            sendNotice: async () => ({ ok: true }),
        } as unknown as MakerAuthDeps)
        const post = (path: string, body: unknown) =>
            auth.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        for (const email of ['one@example.com', 'two@example.com']) {
            await post('/auth/maker/request', { email, makerHandle: 'racer', listingKeys: [] })
        }
        const tokens = links.map((url) => new URLSearchParams(new URL(url).hash.slice(1)).get('token'))
        assert.strictEqual(tokens.length, 2)
        const results = await Promise.all(tokens.map((token) => post('/auth/maker/verify', { token })))
        assert.deepStrictEqual(results.map((res) => res.status).sort(), [200, 409])
        assert.strictEqual(await db.collection('makers').countDocuments({ normalizedHandle: 'racer' }), 1)
    })

    it('never takes more slots than the cap, however many ask at once', async () => {
        const at = new Date()
        const results = await Promise.all(Array.from({ length: 20 }, () => withinDailyCaps(db, at, [['claim:all', 3]])))
        assert.strictEqual(results.filter(Boolean).length, 3)
    })

    it('leaves a previous owner’s row alone when two writes arrive at once', async () => {
        await db.collection('reviews').insertOne({ slug: 's', authorHandle: 'a', authorMakerId: 'old', body: 'first', createdAt: new Date() })
        const filter = { slug: 's', authorHandle: 'a', ...(await ownRowFilter(db as never, { makerId: 'a' })) }
        const results = await Promise.all([1, 2].map(() => db.collection('reviews').updateOne(filter, { $set: { body: 'second' } })))
        assert.deepStrictEqual(results.map((r) => r.matchedCount), [0, 0])
    })

    it('stores a visitor as a keyed hash', () => {
        assert.match(String(visitorKey('203.0.113.9', 'secret')), /^[0-9a-f]{64}$/)
    })
})
