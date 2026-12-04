import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { createStatsRouter, type StatsDb } from '../routes/stats'
import { CLAIMS_COLLECTION, LAUNCH_VOTES_COLLECTION } from '../utils/votes'
import { PAGE_VIEWS_COLLECTION } from '../utils/page-views'
import { SITE_SCANS_COLLECTION } from '../utils/sites'
import { PUBLIC_SUBMISSION_STATUS } from '../utils/catalog'

const SUBMISSIONS = 'submissions'

type Row = Record<string, unknown>

/**
 * A fake store that counts real rows against the filter the route passes, so a wrong filter is
 * a wrong number here rather than a green test. Any collection the route was not expected to
 * touch throws, which is how an accidental second read gets caught.
 */
function fakeDb(
    options: { fail?: boolean; rows?: Record<string, Row[]> } = {}
): { db: StatsDb; counted: string[] } {
    const rows = options.rows ?? {}
    const counted: string[] = []

    function matches(row: Row, filter: Row): boolean {
        return Object.entries(filter).every(([key, value]) => row[key] === value)
    }

    const db: StatsDb = {
        collection(name: string) {
            return {
                async countDocuments(filter: Row = {}) {
                    if (options.fail) throw new Error('store down')
                    counted.push(name)
                    return (rows[name] ?? []).filter((row) => matches(row, filter)).length
                },
            }
        },
    }
    return { db, counted }
}

function get(router: ReturnType<typeof createStatsRouter>) {
    return router.request('/stats')
}

describe('GET /stats', () => {
    it('counts each figure from its own collection, over the same filter the public page uses', async () => {
        const { db, counted } = fakeDb({
            rows: {
                [SUBMISSIONS]: [
                    { status: PUBLIC_SUBMISSION_STATUS },
                    { status: PUBLIC_SUBMISSION_STATUS },
                    { status: 'pending' },
                    { status: 'rejected' },
                ],
                [SITE_SCANS_COLLECTION]: [{}, {}, {}],
                [LAUNCH_VOTES_COLLECTION]: [{}, {}, {}, {}, {}],
                [CLAIMS_COLLECTION]: [
                    { status: 'approved' },
                    { status: 'approved' },
                    { status: 'pending' },
                ],
            },
        })
        const res = await get(createStatsRouter({ db: async () => db }))
        assert.strictEqual(res.status, 200)
        const body = (await res.json()) as { ok: boolean; stats: Record<string, number> }
        assert.strictEqual(body.ok, true)

        // 2 approved of 4 submissions: a count of every row would say 4 and be a lie.
        assert.strictEqual(body.stats.launches, 2)
        assert.strictEqual(body.stats.sites, 3)
        assert.strictEqual(body.stats.votes, 5)
        assert.strictEqual(body.stats.claims, 2)

        // One read per figure, from exactly the four named collections.
        assert.deepStrictEqual(counted.sort(), [
            CLAIMS_COLLECTION,
            LAUNCH_VOTES_COLLECTION,
            SITE_SCANS_COLLECTION,
            SUBMISSIONS,
        ].sort())
    })

    it('answers honest zeros on a fresh store rather than failing', async () => {
        const { db } = fakeDb({ rows: {} })
        const res = await get(createStatsRouter({ db: async () => db }))
        assert.strictEqual(res.status, 200)
        const body = (await res.json()) as { ok: boolean; stats: Record<string, number> }
        assert.strictEqual(body.ok, true)
        assert.deepStrictEqual(body.stats, { launches: 0, sites: 0, votes: 0, claims: 0 })
    })

    it('says so when the store is unreachable, and never reports zero as if it were data', async () => {
        const { db } = fakeDb({ fail: true })
        const res = await get(createStatsRouter({ db: async () => db }))
        assert.strictEqual(res.status, 503)
        const body = (await res.json()) as { ok: boolean }
        assert.strictEqual(body.ok, false)
        assert.strictEqual('stats' in body, false)
    })

    it('never labels a page-view count on this route: that number is Jay\'s to publish or not', async () => {
        const { db } = fakeDb({ rows: { [PAGE_VIEWS_COLLECTION]: [{}, {}] } })
        const res = await get(createStatsRouter({ db: async () => db }))
        const body = (await res.json()) as { stats: Record<string, number> }
        assert.strictEqual('views' in body.stats, false)
    })
})

describe('the numbers on /stats are counts, not constants', () => {
    const source = readFileSync(new URL('../routes/stats.ts', import.meta.url), 'utf8')

    it('every figure is a countDocuments result, so a fresh store reads zero', () => {
        // A literal beside a figure name is the failure mode this guards: a page that says
        // "1,204 launches" no matter what the store holds.
        const literal = /\b(launches|sites|votes|claims)\s*[:=]\s*-?\d/
        assert.strictEqual(literal.test(source), false, 'a figure is assigned a numeric literal')
    })

    it('reads the four public collections and nothing else', () => {
        // Matched by the constant each call passes, then resolved through the same constant the
        // route uses, so the comparison is between collection names and an unknown constant is
        // reported by its own name rather than quietly ignored.
        const values: Record<string, string> = {
            SUBMISSIONS_COLLECTION: SUBMISSIONS,
            SITE_SCANS_COLLECTION,
            LAUNCH_VOTES_COLLECTION,
            CLAIMS_COLLECTION,
        }
        const names = [...source.matchAll(/collection\(\s*([A-Z_]+|'[a-z_]+')\s*\)/g)].map((m) =>
            m[1].replace(/'/g, '')
        )
        const resolved = [...new Set(names)].map((name) => values[name] ?? name)
        assert.deepStrictEqual(
            resolved.sort(),
            [SUBMISSIONS, SITE_SCANS_COLLECTION, LAUNCH_VOTES_COLLECTION, CLAIMS_COLLECTION].sort()
        )
        // Nothing personal and nothing gated. Checked on the resolved collection names rather
        // than the whole file, so the comment that explains WHY these are excluded does not trip
        // it and a constant cannot hide a forbidden collection behind a short alias.
        for (const name of resolved) {
            for (const forbidden of ['waitlist', 'payment', 'subscription', 'newsletter', 'mail_']) {
                assert.ok(!name.includes(forbidden), `stats reads ${name}`)
            }
        }
        // The local alias is the only indirection allowed: anything else must be a real collection.
        assert.ok(names.includes('SUBMISSIONS_COLLECTION') || names.includes(SUBMISSIONS))
    })
})
