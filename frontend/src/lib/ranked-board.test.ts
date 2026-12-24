import { describe, it } from 'node:test'
import assert from 'node:assert'
import { rankedBoard } from './ranking'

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
