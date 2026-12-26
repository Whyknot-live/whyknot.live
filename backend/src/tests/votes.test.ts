import { afterEach, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert'
import { createVotesRouter, type VotesDb } from '../routes/votes'
import { createAdminVotesRouter, type AdminVotesDb } from '../routes/admin-votes'
import { signMakerAuthSession, signMakerSession } from '../utils/maker-session'
import { sign } from 'hono/jwt'
import { VOTES_PER_DAY, byVotes, utcMoment, voteState, voteWindow } from '../utils/vote-rules'
import { isApprovedClaim } from '../utils/votes'
import { weeklyWinners } from '../utils/launch-events'
import { fakeDb } from './fake-db'

const SECRET = 'vote_test_secret_at_least_32_characters'
const DAY = 24 * 60 * 60 * 1000
/** Tuesday. The launch goes live that day, so its voting closes on Monday 28 December. */
const TUESDAY = '2026-12-22'
const CLOSES = Date.parse('2026-12-28T00:00:00Z')

type Row = Record<string, unknown>

const launch = (over: Row = {}): Row => ({
    slug: 'acme', url: 'https://acme.test/', status: 'approved', makerHandle: 'founder', slotDate: TUESDAY,
    createdAt: new Date('2026-12-20T09:00:00Z'), ...over,
})
const maker = (handle: string): Row => ({
    makerId: `id-${handle}`, handle, normalizedHandle: handle, email: `${handle}@example.com`, createdAt: new Date('2026-12-01T00:00:00Z'),
})

function setup(launches: Row[], handles: string[], extra: Record<string, Row[]> = {}) {
    const db = fakeDb({ submissions: launches, makers: handles.map(maker), ...extra })
    let at = new Date('2026-12-23T12:00:00Z')
    const now = () => at
    const router = createVotesRouter({ db: async () => db as unknown as VotesDb, secret: () => SECRET, now })
    const admin = createAdminVotesRouter({ db: async () => db as unknown as AdminVotesDb, now })
    const ask = async (method: string, path: string, handle: string | null) => {
        const token = handle && (await signMakerAuthSession(
            { makerId: `id-${handle.toLowerCase()}`, makerHandle: handle, email: `${handle.toLowerCase()}@example.com` }, SECRET))
        const res = await router.request(path, { method, headers: token ? { Authorization: `Bearer ${token}` } : {} })
        return { status: res.status, body: (await res.json()) as Row }
    }
    return {
        db, admin, router,
        setTime: (when: string | number) => { at = new Date(when) },
        vote: (handle: string | null, slug = 'acme') => ask('POST', `/launches/${slug}/vote`, handle),
        takeBack: (handle: string | null, slug = 'acme') => ask('DELETE', `/launches/${slug}/vote`, handle),
        mine: (handle: string | null) => ask('GET', '/votes/mine', handle),
        rows: () => db.stores.launch_votes ?? [],
        count: (slug = 'acme') => Number(db.stores.submissions.find((row) => row.slug === slug)?.votes ?? 0),
    }
}

describe('one equal vote per person per launch', () => {
    it('counts ten accounts as ten votes, all the same, whatever any of them has proved', async () => {
        const people = Array.from({ length: 10 }, (_, i) => `person${i}`)
        const t = setup([launch()], people, {
            claims: [{ status: 'approved', makerHandle: 'person0', makerId: 'id-person0', domain: 'person0.test' }],
        })
        const answers = await Promise.all(people.map((name) => t.vote(name)))
        assert.ok(answers.every((answer) => answer.status === 200 && answer.body.created === true))
        assert.strictEqual(t.count(), 10)
        assert.ok(t.rows().every((row) => !('weight' in row) && !('source' in row)))
    })

    it('counts twenty presses at once as one vote', async () => {
        const t = setup([launch()], ['sam'])
        const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => t.vote(i % 2 ? 'sam' : 'SAM')))
        assert.strictEqual(answers.filter((answer) => answer.body.created === true).length, 1)
        assert.strictEqual(t.rows().length, 1)
        assert.strictEqual(t.count(), 1)
        assert.strictEqual(t.db.stores.maker_mail_slots[0].count, 1, 'and as one of the day’s votes')
    })

    it('does not count without the unique index', async () => {
        const t = setup([launch()], ['sam'])
        const plain = t.db.collection
        const broken = {
            ...t.db,
            collection: (name: string) => ({ ...plain(name), createIndex: async () => { throw new Error('refused') } }),
        }
        const router = createVotesRouter({ db: async () => broken as unknown as VotesDb, secret: () => SECRET, now: () => new Date('2026-12-23T12:00:00Z') })
        const token = await signMakerAuthSession({ makerId: 'id-sam', makerHandle: 'sam', email: 'sam@example.com' }, SECRET)
        const res = await router.request('/launches/acme/vote', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
        assert.strictEqual(res.status, 503)
        assert.strictEqual(t.rows().length, 0)
    })

    it('keeps the vote’s truth row when the count is down, and a repeat heals it', async () => {
        const t = setup([launch()], ['sam'])
        const plain = t.db.collection
        let down = true
        const broken = {
            ...t.db,
            collection: (name: string) => name === 'submissions'
                ? {
                    ...plain(name),
                    updateOne: async (filter: Row, update: Row, options?: { upsert?: boolean }) => {
                        if (down && (update.$set as Row | undefined)?.votes !== undefined) throw new Error('down')
                        return plain(name).updateOne(filter, update, options)
                    },
                }
                : plain(name),
        }
        const router = createVotesRouter({ db: async () => broken as unknown as VotesDb, secret: () => SECRET, now: () => new Date('2026-12-23T12:00:00Z') })
        const token = await signMakerAuthSession({ makerId: 'id-sam', makerHandle: 'sam', email: 'sam@example.com' }, SECRET)
        const res = await router.request('/launches/acme/vote', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
        assert.strictEqual(res.status, 500)
        assert.strictEqual(t.rows().length, 1)
        assert.strictEqual(t.count(), 0)
        down = false
        const healed = await router.request('/launches/acme/vote', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
        assert.strictEqual(healed.status, 200)
        assert.deepStrictEqual(await healed.json(), { ok: true, votes: 1, created: false })
        assert.strictEqual(t.count(), 1)
    })
    it('a repeat heals a vote left out of the count and still keeps an older launch’s base', async () => {
        const crashed = setup([launch({ votes: 0 })], ['sam'], {
            launch_votes: [{ slug: 'acme', voterHandle: 'sam', makerId: 'id-sam', createdAt: new Date('2026-12-23T11:00:00Z') }]
        })
        assert.deepStrictEqual((await crashed.vote('sam')).body, { ok: true, votes: 1, created: false })
        crashed.db.stores.submissions[0].votes = 4
        assert.strictEqual((await crashed.vote('sam')).body.votes, 1, 'the rows, not a second increment, heal the total')

        const old = setup([launch({ votes: 7 })], ['sam'])
        assert.strictEqual((await old.vote('sam')).body.votes, 8, 'the seven pre-row votes are not thrown away')
    })
})

describe('who can vote', () => {
    it('refuses a visitor, a made-up token, a listing key and a signed-out session, and touches no votes', async () => {
        const t = setup([launch()], ['sam'])
        assert.strictEqual((await t.vote(null)).status, 401)
        assert.strictEqual((await t.takeBack(null)).status, 401)
        assert.strictEqual((await t.mine(null)).status, 401)
        for (const token of ['nonsense', await signMakerSession({ slug: 'acme', makerHandle: 'sam' }, SECRET)]) {
            const res = await t.router.request('/launches/acme/vote', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
            assert.strictEqual(res.status, 401)
        }
        t.db.stores.makers[0].sessionVersion = 1
        assert.strictEqual((await t.vote('sam')).status, 401)
        assert.strictEqual(t.rows().length, 0)
    })

    it('refuses a maker on their own launch: by handle, by the account that sent it in, by their approved website', async () => {
        const t = setup(
            [
                launch(),
                launch({ slug: 'alias', makerHandle: 'other-name', submittedBy: 'id-founder', url: 'https://alias.test' }),
                launch({ slug: 'claimed', makerHandle: 'agency', url: 'https://www.claimed.test/home' }),
                launch({ slug: 'old-claim', makerHandle: 'agency', url: 'https://old.test' }),
            ],
            ['founder'],
            {
                claims: [
                    { status: 'approved', makerId: 'id-founder', domain: 'claimed.test' },
                    { status: 'approved', ownerEmail: 'founder@example.com', domain: 'old.test' },
                ],
            },
        )
        for (const slug of ['acme', 'alias', 'claimed', 'old-claim']) {
            const { status, body } = await t.vote(slug === 'acme' ? 'Founder' : 'founder', slug)
            assert.deepStrictEqual([slug, status, body.error], [slug, 403, 'own_launch'])
        }
        assert.strictEqual(t.rows().length, 0)
    })

    it('treats a maker’s second account as a normal account', async () => {
        const t = setup([launch()], ['founder', 'founder2'])
        assert.strictEqual((await t.vote('founder')).status, 403)
        assert.strictEqual((await t.vote('founder2')).status, 200)
        assert.strictEqual(t.count(), 1)
    })

    it('never sends a voter’s name back', async () => {
        const t = setup([launch()], ['sam'])
        assert.doesNotMatch(JSON.stringify((await t.vote('sam')).body), /sam/)
    })

    it('hides a launch the board does not show', async () => {
        const t = setup([launch({ status: 'queued' })], ['sam'])
        assert.strictEqual((await t.vote('sam')).status, 404)
        assert.strictEqual((await t.vote('sam', 'missing')).status, 404)
    })
})

describe('taking a vote back', () => {
    it('removes it once, however many presses arrive together, and allows a new one', async () => {
        const t = setup([launch()], ['sam', 'ana'])
        await t.vote('sam')
        await t.vote('ana')
        assert.deepStrictEqual((await t.mine('sam')).body.slugs, ['acme'])
        const answers = await Promise.all(Array.from({ length: 10 }, () => t.takeBack('sam')))
        assert.strictEqual(answers.filter((answer) => answer.body.takenBack === true).length, 1)
        assert.strictEqual(t.count(), 1, 'ana still counts')
        assert.deepStrictEqual((await t.mine('sam')).body.slugs, [])
        assert.strictEqual((await t.vote('sam')).body.votes, 2)
    })

    it('does nothing for somebody with no vote', async () => {
        const t = setup([launch()], ['sam', 'ana'])
        await t.vote('ana')
        assert.deepStrictEqual((await t.takeBack('sam')).body, { ok: true, votes: 1, takenBack: false })
    })

    it('ends level after votes and take-backs fired together', async () => {
        const t = setup([launch()], ['sam'])
        for (let round = 0; round < 3; round += 1) {
            await Promise.all([t.vote('sam'), t.takeBack('sam'), t.vote('sam'), t.takeBack('sam')])
            assert.strictEqual(t.count(), t.rows().length)
        }
    })
})

describe('the fixed week', () => {
    it('is open from the launch day to the last moment of Sunday, and shut one second either side', async () => {
        const t = setup([launch()], ['early', 'first', 'last', 'late'])
        t.setTime('2026-12-21T23:59:59Z')
        assert.deepStrictEqual(await t.vote('early'), { status: 409, body: { error: 'voting_not_open' } })
        t.setTime('2026-12-22T00:00:00Z')
        assert.strictEqual((await t.vote('first')).status, 200)
        t.setTime(CLOSES - 1)
        assert.strictEqual((await t.vote('last')).status, 200)
        t.setTime(CLOSES)
        assert.strictEqual((await t.vote('late')).body.error, 'voting_closed')
        t.setTime(CLOSES + 1000)
        assert.deepStrictEqual(await t.vote('late'), { status: 409, body: { error: 'voting_closed' } })
        assert.deepStrictEqual(await t.takeBack('last'), { status: 409, body: { error: 'voting_closed' } })
        assert.strictEqual(t.count(), 2)
    })

    it('closes on the next Monday whichever day the launch goes live, new year included', () => {
        for (let day = 0; day < 7; day += 1) {
            const { opensAt, closesAt } = voteWindow(Date.parse('2026-12-28T00:00:00Z') + day * DAY)
            assert.strictEqual(closesAt.toISOString(), '2027-01-04T00:00:00.000Z')
            assert.strictEqual(voteState(opensAt, opensAt), 'open')
            assert.strictEqual(voteState(opensAt, closesAt), 'closed')
        }
        assert.strictEqual(utcMoment(CLOSES), 'Monday 28 December 2026, 00:00 UTC')
    })

    it('goes to most votes, then to the launch submitted first, and only once it is over', () => {
        const row = (slug: string, votes: number, submittedAt: string, comments = 0) =>
            ({ slug, votes, comments, submittedAt, publishedAt: `${TUESDAY}T00:00:00Z` })
        const rows = [
            row('a-later', 5, '2026-12-20T09:00:01Z'),
            row('z-earlier', 5, '2026-12-20T09:00:00Z'),
            row('talked-about', 4, '2026-12-01T09:00:00Z', 500),
        ]
        assert.deepStrictEqual([...rows].sort(byVotes).map((r) => r.slug), ['z-earlier', 'a-later', 'talked-about'])
        assert.strictEqual(weeklyWinners(rows, CLOSES).get('2026-W52')?.slug, 'z-earlier')
        assert.strictEqual(weeklyWinners(rows, CLOSES - 1).size, 0, 'an open week has no winner')
        assert.strictEqual(weeklyWinners(rows.map((r) => ({ ...r, votes: 0 })), CLOSES).size, 0, 'nobody voted, nobody won')
    })
})

describe('the daily limit', () => {
    it(`lets one account cast ${VOTES_PER_DAY} votes a day, even all at once, and not one more by taking some back`, async () => {
        const slugs = Array.from({ length: VOTES_PER_DAY + 5 }, (_, i) => `launch-${i}`)
        const t = setup(slugs.map((slug) => launch({ slug, url: `https://${slug}.test` })), ['sam', 'ana'])
        const answers = await Promise.all(slugs.map((slug) => t.vote('sam', slug)))
        assert.strictEqual(answers.filter((answer) => answer.status === 200).length, VOTES_PER_DAY)
        assert.strictEqual(answers.filter((answer) => answer.body.error === 'daily_limit').length, 5)

        const cast = slugs[answers.findIndex((answer) => answer.status === 200)]
        const refused = slugs[answers.findIndex((answer) => answer.status === 429)]
        assert.strictEqual((await t.vote('sam', cast)).body.created, false, 'a second tap is answered, not refused')
        await t.takeBack('sam', cast)
        assert.strictEqual((await t.vote('sam', refused)).status, 429)
        assert.strictEqual((await t.vote('ana', refused)).status, 200, 'the limit is per account')
        t.setTime('2026-12-24T00:00:00Z')
        assert.strictEqual((await t.vote('sam', refused)).status, 200)
    })
})

describe('removing a fake vote', () => {
    const saved = { ...process.env }
    beforeEach(() => { Object.assign(process.env, { MONGODB_URI: 'mongodb://127.0.0.1:1', MONGODB_DB: 'whyknot_votes_test', ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53), ADMIN_JWT_SECRET: SECRET }) })
    afterEach(() => { process.env = { ...saved } })

    it('needs an editor and a reason, counts once, keeps the record, and cannot be voted around', async () => {
        const t = setup([launch()], ['sam', 'ana'])
        await t.vote('sam')
        await t.vote('ana')
        const post = async (body: Row, headers: Record<string, string>) =>
            t.admin.request('/admin/votes/remove', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
        const editor = { cookie: `adminToken=${await sign({ sub: 'admin', exp: Math.floor(Date.now() / 1000) + 600 }, SECRET, 'HS256')}`, origin: 'https://whyknot.live' }
        const fake = { slug: 'acme', voterHandle: 'sam', reason: 'Bought on a forum' }

        assert.strictEqual((await post(fake, {})).status, 401)
        assert.strictEqual((await post({ ...fake, reason: ' ' }, editor)).status, 400)
        assert.strictEqual(t.count(), 2)

        // Simulate a crash after a previous count write: the surviving rows still say two.
        t.db.stores.submissions[0].votes = 8
        const answers = await Promise.all(Array.from({ length: 5 }, () => post(fake, editor)))
        assert.deepStrictEqual(answers.map((answer) => answer.status).sort(), [200, 404, 404, 404, 404])
        assert.strictEqual(t.count(), 1)

        assert.strictEqual((await t.vote('sam')).body.error, 'vote_removed')
        assert.strictEqual((await t.takeBack('sam')).body.takenBack, false, 'the voter cannot wipe the record')
        assert.deepStrictEqual((await t.mine('sam')).body.slugs, [])
        assert.strictEqual(t.count(), 1)

        const listed = await (await t.admin.request('/admin/votes?show=removed', { headers: editor })).json() as { votes: Row[] }
        assert.deepStrictEqual(listed.votes, [{
            slug: 'acme', voterHandle: 'sam', votedAt: '2026-12-23T12:00:00.000Z', joinedAt: '2026-12-01T00:00:00.000Z',
            removedAt: '2026-12-23T12:00:00.000Z', reason: 'Bought on a forum',
        }])
    })
})

describe('an approved claim counts only for its own account', () => {
    it('refuses another handle, another account and another email', () => {
        const jay = { voterHandle: 'jay', makerId: 'maker-jay', email: 'jay@example.com' }
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'jo', makerId: 'maker-jay', ownerEmail: 'jay@example.com' }, jay),
            false
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'Jay', makerId: 'maker-jay' }, jay),
            true
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'Jay', ownerEmail: 'JAY@example.com' }, jay),
            true
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'jay', makerId: 'other-maker', ownerEmail: 'jay@example.com' }, jay),
            false
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'jay', ownerEmail: 'someone-else@example.com' }, jay),
            false
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'approved', makerHandle: 'jay' }, jay),
            false
        )
        assert.strictEqual(
            isApprovedClaim({ status: 'pending', makerHandle: 'jay', makerId: 'maker-jay' }, jay),
            false
        )
        assert.strictEqual(isApprovedClaim(null, jay), false)
    })
})
