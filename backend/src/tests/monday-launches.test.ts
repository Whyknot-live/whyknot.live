import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createSubmitRouter, type SubmitDb } from '../routes/submit'
import { isMonday, nextMonday, nextMondays, voteWindow } from '../utils/vote-rules'
import { fakeDb } from './fake-db'

const SECRET = 'monday_submit_test_secret_at_least_32_characters'
const DAY = 24 * 60 * 60 * 1000

type Row = Record<string, unknown>

function submitAt(now: Date) {
    const db = fakeDb({ submissions: [], makers: [] })
    const router = createSubmitRouter({ db: async () => db as unknown as SubmitDb, secret: () => SECRET, now: () => now })
    let serial = 0
    const submit = async (slotDate?: unknown) => {
        serial += 1
        const body: Row = {
            url: `https://launch-${serial}.test`,
            name: `Launch ${serial}`,
            tagline: 'A fair Monday launch',
            topics: [],
            makerHandle: `maker${serial}`,
        }
        if (slotDate !== undefined) body.slotDate = slotDate
        const res = await router.request('/api/submit', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
        })
        return { status: res.status, body: (await res.json()) as Row }
    }
    return { db, submit }
}

describe('Monday launch helpers', () => {
    it('always means the Monday strictly after today in UTC, across Sunday, Monday and New Year', () => {
        assert.equal(nextMonday('2026-12-20T23:59:59Z').toISOString(), '2026-12-21T00:00:00.000Z')
        assert.equal(nextMonday('2026-12-21T00:00:00Z').toISOString(), '2026-12-28T00:00:00.000Z')
        assert.equal(nextMonday('2026-12-21T18:30:00Z').toISOString(), '2026-12-28T00:00:00.000Z')
        assert.equal(nextMonday('2026-12-31T12:00:00Z').toISOString(), '2027-01-04T00:00:00.000Z')
    })

    it('lists consecutive Monday midnights and gives each new launch exactly seven days', () => {
        const mondays = nextMondays('2026-12-31T12:00:00Z', 8)
        assert.equal(mondays.length, 8)
        assert.equal(mondays[0].toISOString(), '2027-01-04T00:00:00.000Z')
        assert.equal(mondays[7].toISOString(), '2027-02-22T00:00:00.000Z')
        for (const monday of mondays) {
            assert.equal(isMonday(monday), true)
            assert.equal(monday.toISOString().slice(11), '00:00:00.000Z')
            const { opensAt, closesAt } = voteWindow(monday)
            assert.equal(closesAt.getTime() - opensAt.getTime(), 7 * DAY)
        }
        assert.equal(isMonday('2027-01-05'), false)
        assert.deepEqual(nextMondays('2026-12-31', 0), [])
    })
})

describe('submit launch day', () => {
    it('defaults a Sunday submit to the next day, Monday at midnight', async () => {
        const t = submitAt(new Date('2026-12-20T12:00:00Z'))
        const answer = await t.submit()
        assert.equal(answer.status, 201)
        assert.equal(answer.body.slotDate, '2026-12-21')
        assert.equal(t.db.stores.submissions[0].slotDate, '2026-12-21')
    })

    it('uses the following Monday even when submitted on Monday', async () => {
        const t = submitAt(new Date('2026-12-21T00:00:00Z'))
        const answer = await t.submit()
        assert.equal(answer.status, 201)
        assert.equal(answer.body.slotDate, '2026-12-28')
    })

    it('crosses 31 December into the correct Monday of the new year', async () => {
        const t = submitAt(new Date('2026-12-31T12:00:00Z'))
        const answer = await t.submit()
        assert.equal(answer.status, 201)
        assert.equal(answer.body.slotDate, '2027-01-04')
    })

    it('keeps the chosen eighth Monday and lets any number of launches share it', async () => {
        const t = submitAt(new Date('2026-12-21T12:00:00Z'))
        const first = await t.submit('2027-02-15')
        const second = await t.submit('2027-02-15')
        assert.equal(first.status, 201)
        assert.equal(second.status, 201)
        assert.deepEqual(t.db.stores.submissions.map((row) => row.slotDate), ['2027-02-15', '2027-02-15'])
    })

    it('answers invalid_slot for a non-Monday, today, the past, the ninth Monday and malformed values', async () => {
        const t = submitAt(new Date('2026-12-21T12:00:00Z'))
        for (const slotDate of ['2026-12-22', '2026-12-21', '2026-12-14', '2027-02-22', '28-Dec-2026', null]) {
            const answer = await t.submit(slotDate)
            assert.equal(answer.status, 400)
            assert.deepEqual(answer.body, { error: 'invalid_slot' })
        }
        assert.equal(t.db.stores.submissions.length, 0)
    })
})
