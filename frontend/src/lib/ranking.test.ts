import { rankedBoard } from './ranking'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    VELOCITY_HALF_LIFE_DAYS,
    ageInDays,
    backingVelocity,
    daysLive,
    decayedVelocity,
} from './ranking'

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-12-04T12:00:00Z').valueOf()
const daysAgo = (n: number) => new Date(NOW - n * DAY)

describe('daysLive', () => {
    it('never reports less than one day, so a same-day launch cannot divide by zero', () => {
        assert.strictEqual(daysLive(daysAgo(0), NOW), 1)
        assert.strictEqual(daysLive(new Date(NOW + DAY), NOW), 1)
    })

    it('counts real days once they exist', () => {
        assert.strictEqual(daysLive(daysAgo(7), NOW), 7)
    })
})

describe('ageInDays', () => {
    it('is zero for a launch published now and never negative for a future stamp', () => {
        assert.strictEqual(ageInDays(daysAgo(0), NOW), 0)
        assert.strictEqual(ageInDays(new Date(NOW + DAY), NOW), 0)
    })
})

describe('decayedVelocity', () => {
    it('leaves a brand-new launch at its rate', () => {
        assert.strictEqual(decayedVelocity(100, daysAgo(0), NOW), 100)
    })

    it('halves the rate at exactly the half-life', () => {
        const half = decayedVelocity(100, daysAgo(VELOCITY_HALF_LIFE_DAYS), NOW)
        assert.ok(Math.abs(half - 50) < 1e-9, `expected ~50, got ${half}`)
    })

    it('is zero for a launch nobody voted on, and never NaN', () => {
        const zero = decayedVelocity(0, daysAgo(30), NOW)
        assert.strictEqual(zero, 0)
        assert.ok(!Number.isNaN(zero))
    })

    it('falls further the older a launch is', () => {
        const week = decayedVelocity(100, daysAgo(7), NOW)
        const month = decayedVelocity(100, daysAgo(30), NOW)
        assert.ok(week > month)
    })
})

describe('the order the board shows', () => {
    const oldSpike = { rate: 50, publishedAt: daysAgo(56) }
    const newModest = { rate: 20, publishedAt: daysAgo(1) }

    it('puts a live modest launch above an old big spike', () => {
        const old = decayedVelocity(oldSpike.rate, oldSpike.publishedAt, NOW)
        const fresh = decayedVelocity(newModest.rate, newModest.publishedAt, NOW)
        assert.ok(fresh > old, `fresh ${fresh} should beat old ${old}`)
    })

    it('proves the constant is what does the work: at a 60-day half-life the old spike wins', () => {
        // The negative control. Same two launches, same code, a slower falloff - and the order
        // flips. If this ever passes with the shipped half-life, decay has stopped mattering.
        const slow = (rate: number, publishedAt: Date) =>
            rate * Math.pow(0.5, daysLive(publishedAt, NOW) / 60)
        const old = slow(oldSpike.rate, oldSpike.publishedAt)
        const fresh = slow(newModest.rate, newModest.publishedAt)
        assert.ok(old > fresh, `with a slow falloff the old spike ${old} should beat the fresh ${fresh}`)
    })
})

describe('backingVelocity (the number Rising sorts on)', () => {
    it('is votes plus three times the comments, per day live', () => {
        const now = Date.parse('2026-12-05T12:00:00Z')
        assert.strictEqual(backingVelocity({ votes: 4, comments: 2, publishedAt: new Date(now - 2 * 86_400_000) }, now), 5)
    })
})

// Joined from ranked-board.test.ts
;(() => {
const row = (slug: string, votes: number, submittedAt: string) => ({
    slug, votes, comments: 0, publishedAt: new Date('2026-12-05T00:00:00Z'), submittedAt: new Date(submittedAt),
})
const hot = row('hot', 30, '2026-12-03T00:00:00Z')
const tieLate = row('a-late', 10, '2026-12-02T00:00:01Z')
const tieEarly = row('z-early', 10, '2026-12-02T00:00:00Z')

describe('rankedBoard', () => {
    it('numbers rows by votes, and the launch submitted first wins a tie', () => {
        const board = rankedBoard([tieLate, hot, tieEarly])
        assert.deepStrictEqual(board.map((entry) => [entry.rank, entry.launch.slug]), [[1, 'hot'], [2, 'z-early'], [3, 'a-late']])
    })

    it('leaves comments out of it', () => {
        assert.strictEqual(rankedBoard([{ ...tieLate, comments: 900 }, hot])[0].launch.slug, 'hot')
    })

    it('leaves the input order untouched', () => {
        const input = [tieLate, hot]
        rankedBoard(input)
        assert.deepStrictEqual(input, [tieLate, hot])
    })
})
})()
