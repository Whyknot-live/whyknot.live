/**
 * The claims the stand-in store cannot prove, because it enforces its own rules: the unique
 * indexes, and two writes at the same moment. Run against a throwaway MongoDB only:
 *
 *   MAKER_TEST_MONGODB_URI=mongodb://127.0.0.1:27017 bun test ./src/tests/maker-db.check.ts
 *
 * Not part of `bun test`: the name keeps it out, and it fails loudly without a database.
 */
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert'
import { MongoClient, type Db } from 'mongodb'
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
