import { test } from 'node:test'
import assert from 'node:assert'
import { sign } from 'hono/jwt'
import { createAdminVotesRouter, type AdminVotesDb } from '../routes/admin-votes'
import { MAKERS_COLLECTION } from '../utils/maker-handle'
import { LAUNCH_VOTES_COLLECTION } from '../utils/votes'

type Row = Record<string, unknown>

function fakeDb(votes: Row[], makers: Row[]): AdminVotesDb {
    return {
        collection(name: string) {
            const source = name === LAUNCH_VOTES_COLLECTION ? votes : name === MAKERS_COLLECTION ? makers : null
            if (!source) throw new Error(`unexpected collection ${name}`)
            return {
                find(filter: Row) {
                    const matched = source.filter((row) => {
                        if (name !== MAKERS_COLLECTION) return true
                        return (filter.normalizedHandle as { $in: unknown[] }).$in.includes(row.normalizedHandle)
                    })
                    return {
                        toArray: async () => matched,
                        sort(order: Record<string, 1 | -1>) {
                            const direction = order.createdAt
                            const sorted = [...matched].sort((a, b) =>
                                ((a.createdAt as Date).valueOf() - (b.createdAt as Date).valueOf()) * direction,
                            )
                            return {
                                limit(n: number) {
                                    return { toArray: async () => sorted.slice(0, n) }
                                },
                            }
                        },
                    }
                },
                findOne: async () => null,
                countDocuments: async () => source.length,
                updateOne: async () => ({ modifiedCount: 0 }),
            }
        },
    }
}

test('a separate maker cap cannot leave a voter on the page without an account age', async () => {
    const votes = Array.from({ length: 200 }, (_, i) => ({
        slug: 'launch',
        voterHandle: `voter-${i}`,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
    }))
    const makers = [
        { normalizedHandle: 'voter-0', createdAt: new Date('2019-01-01T00:00:00Z') },
        { normalizedHandle: 'voter-0', createdAt: new Date('2019-01-02T00:00:00Z') },
        ...Array.from({ length: 199 }, (_, i) => ({
            normalizedHandle: `voter-${i + 1}`,
            createdAt: new Date(Date.UTC(2020, 0, 1, 0, 0, i)),
        })),
    ]
    const before = { ...process.env }
    const secret = 'admin-votes-test-secret-at-least-32-characters'
    Object.assign(process.env, {
        MONGODB_URI: 'mongodb://127.0.0.1:1/test', MONGODB_DB: 'whyknot-test', ADMIN_JWT_SECRET: secret,
        ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53),
    })
    try {
        const token = await sign({ sub: 'admin', exp: Math.floor(Date.now() / 1000) + 600 }, secret)
        const router = createAdminVotesRouter({ db: async () => fakeDb(votes, makers) })
        const response = await router.request('/admin/votes', { headers: { cookie: `adminToken=${token}` } })
        assert.strictEqual(response.status, 200)
        const body = (await response.json()) as { votes: Array<{ voterHandle: string; joinedAt: string | null }> }
        assert.strictEqual(body.votes.length, 200)
        assert.notStrictEqual(body.votes.find((vote) => vote.voterHandle === 'voter-199')?.joinedAt, null)
    } finally {
        for (const key of Object.keys(process.env)) if (!(key in before)) delete process.env[key]
        Object.assign(process.env, before)
    }
})
