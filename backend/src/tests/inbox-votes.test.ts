import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createVotesRouter, type VotesDb } from '../routes/votes'
import { signMakerAuthSession } from '../utils/maker-session'
import { inboxHash, inboxKey } from '../utils/votes'
import { fakeDb } from './fake-db'

const SECRET = 'inbox_vote_test_secret_at_least_32_characters'
const NOW = new Date('2026-12-23T12:00:00Z')

type Row = Record<string, unknown>
type Account = { handle: string; email: string }

function setup(accounts: Account[], voteRows: Row[] = [], initialVotes = 0) {
    const db = fakeDb({
        submissions: [{
            slug: 'acme',
            url: 'https://acme.test/',
            status: 'approved',
            makerHandle: 'founder',
            slotDate: '2026-12-21',
            createdAt: new Date('2026-12-20T09:00:00Z'),
            votes: initialVotes,
        }],
        makers: accounts.map(({ handle, email }) => ({
            makerId: `id-${handle}`,
            handle,
            normalizedHandle: handle,
            email,
            createdAt: new Date('2026-12-01T00:00:00Z'),
        })),
        launch_votes: voteRows,
    })
    const router = createVotesRouter({ db: async () => db as unknown as VotesDb, secret: () => SECRET, now: () => NOW })
    const ask = async (method: string, path: string, handle: string) => {
        const account = accounts.find((row) => row.handle === handle)!
        const token = await signMakerAuthSession(
            { makerId: `id-${handle}`, makerHandle: handle, email: account.email },
            SECRET,
        )
        const res = await router.request(path, { method, headers: { Authorization: `Bearer ${token}` } })
        return { status: res.status, body: (await res.json()) as Row }
    }
    return {
        db,
        vote: (handle: string) => ask('POST', '/launches/acme/vote', handle),
        takeBack: (handle: string) => ask('DELETE', '/launches/acme/vote', handle),
        mine: (handle: string) => ask('GET', '/votes/mine', handle),
        rows: () => db.stores.launch_votes,
        count: () => Number(db.stores.submissions[0].votes ?? 0),
    }
}

const originalHash = inboxHash

afterEach(() => {
    // Guards against an accidental test mutation of the pure hash helper's module binding.
    assert.equal(inboxHash, originalHash)
})

describe('one canonical inbox', () => {
    it('normalises case and plus tags everywhere, and Gmail dots and domains only for Gmail', () => {
        assert.equal(inboxKey(' Me+One@Example.COM '), 'me@example.com')
        assert.equal(inboxKey('me+two@x.com'), 'me@x.com')
        assert.equal(inboxKey('J.A.Y+launch@GoogleMail.com'), 'jay@gmail.com')
        assert.equal(inboxKey('jay@gmail.com'), 'jay@gmail.com')
        assert.equal(inboxKey('j.a.y+launch@example.com'), 'j.a.y@example.com')
    })

    it('answers an alias exactly like the same account and stores only the keyed inbox hash', async () => {
        const t = setup([
            { handle: 'one', email: 'me+1@x.com' },
            { handle: 'two', email: 'me+2@x.com' },
        ])
        assert.equal((await t.vote('one')).body.created, true)
        const sameAccount = await t.vote('one')
        const sameInbox = await t.vote('two')
        assert.deepEqual(sameInbox, sameAccount)
        assert.equal(sameInbox.body.created, false)
        assert.equal(t.rows().length, 1)
        assert.equal(t.count(), 1)
        assert.deepEqual((await t.mine('two')).body.slugs, ['acme'])

        const row = t.rows()[0]
        assert.equal(row.inboxHash, inboxHash('me@x.com', SECRET))
        assert.equal('email' in row, false)
        assert.doesNotMatch(JSON.stringify(row), /me\+1@x\.com|me\+2@x\.com|me@x\.com/i)
    })

    it('makes simultaneous Gmail and googlemail aliases one vote', async () => {
        const t = setup([
            { handle: 'first', email: 'j.a.y+one@googlemail.com' },
            { handle: 'second', email: 'jay@gmail.com' },
        ])
        const answers = await Promise.all(
            Array.from({ length: 20 }, (_, index) => t.vote(index % 2 ? 'first' : 'second')),
        )
        assert.ok(answers.every((answer) => answer.status === 200))
        assert.equal(answers.filter((answer) => answer.body.created === true).length, 1)
        assert.equal(t.rows().length, 1)
        assert.equal(t.count(), 1)
    })

    it('allows the same inbox to take back through an alias and vote again', async () => {
        const t = setup([
            { handle: 'one', email: 'me+1@x.com' },
            { handle: 'two', email: 'me+2@x.com' },
        ])
        await t.vote('one')
        assert.deepEqual(await t.takeBack('two'), { status: 200, body: { ok: true, votes: 0, takenBack: true } })
        const again = await t.vote('two')
        assert.equal(again.body.created, true)
        assert.equal(again.body.votes, 1)
        assert.equal(t.rows().length, 1)
    })

    it('keeps an editor-removed fake vote blocking every alias of the inbox', async () => {
        const email = 'j.a.y+fake@googlemail.com'
        const t = setup(
            [
                { handle: 'one', email },
                { handle: 'two', email: 'jay@gmail.com' },
            ],
            [{
                slug: 'acme',
                voterHandle: 'one',
                inboxHash: inboxHash(email, SECRET),
                createdAt: NOW,
                removedAt: NOW,
                reason: 'fake',
            }],
        )
        assert.deepEqual(await t.vote('two'), { status: 403, body: { error: 'vote_removed' } })
        assert.equal((await t.takeBack('two')).body.takenBack, false)
        assert.equal(t.rows().length, 1)
    })

    it('keeps a legacy row without a hash working and gains the hash on a later vote', async () => {
        const t = setup(
            [
                { handle: 'one', email: 'me+1@x.com' },
                { handle: 'two', email: 'me+2@x.com' },
            ],
            [{ slug: 'acme', voterHandle: 'one', makerId: 'id-one', createdAt: NOW }],
            1,
        )
        assert.equal((await t.vote('one')).body.created, false)
        assert.equal(t.rows().length, 1)
        assert.equal('inboxHash' in t.rows()[0], false)
        assert.equal((await t.takeBack('one')).body.takenBack, true)
        assert.equal((await t.vote('two')).body.created, true)
        assert.equal(t.rows().length, 1)
        assert.equal(t.rows()[0].inboxHash, inboxHash('me@x.com', SECRET))
        assert.equal(t.count(), 1)
    })
})
