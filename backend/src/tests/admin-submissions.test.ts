import { describe, it } from 'node:test'
import assert from 'node:assert'
import { buildSubmissionFilter, buildSubmissionStats } from '../routes/admin'

describe('buildSubmissionFilter', () => {
  it('returns an empty filter when status and search are blank', () => {
    assert.deepStrictEqual(buildSubmissionFilter('', '   '), {})
  })

  it('filters by trimmed status', () => {
    assert.deepStrictEqual(buildSubmissionFilter(' queued ', ''), { status: 'queued' })
  })

  it('builds case-insensitive $or regex across name, url, and makerHandle', () => {
    const filter = buildSubmissionFilter('approved', 'pulsegrid.io')
    assert.strictEqual(filter.status, 'approved')
    const clauses = filter.$or ?? []
    assert.strictEqual(clauses.length, 3)

    const nameRegex = (clauses[0] as { name: RegExp }).name
    assert.ok(nameRegex instanceof RegExp)
    assert.strictEqual(nameRegex.test('PulseGrid.io'), true)
    assert.strictEqual(nameRegex.test('pulsegridXio'), false)

    const urlRegex = (clauses[1] as { url: RegExp }).url
    assert.strictEqual(urlRegex.test('https://pulsegrid.io'), true)

    const makerRegex = (clauses[2] as { makerHandle: RegExp }).makerHandle
    assert.strictEqual(makerRegex.test('ananya'), false)
  })

  it('escapes regex special characters safely', () => {
    const filter = buildSubmissionFilter('', 'foo+bar(1)[a]')
    const clauses = filter.$or ?? []
    const regex = (clauses[0] as { name: RegExp }).name
    assert.strictEqual(regex.test('foo+bar(1)[a]'), true)
    assert.strictEqual(regex.test('foobar1a'), false)
  })
})

describe('buildSubmissionStats', () => {
  it('defaults all four statuses to zero when empty', () => {
    assert.deepStrictEqual(buildSubmissionStats([]), {
      queued: 0,
      approved: 0,
      changes_requested: 0,
      rejected: 0,
    })
  })

  it('maps aggregated status rows and ignores unknown statuses', () => {
    const stats = buildSubmissionStats([
      { status: 'queued', count: 14 },
      { status: 'approved', count: 82 },
      { status: 'changes_requested', count: 6 },
      { status: 'rejected', count: 9 },
      { status: 'draft', count: 3 },
      { status: null, count: 1 },
    ])
    assert.deepStrictEqual(stats, {
      queued: 14,
      approved: 82,
      changes_requested: 6,
      rejected: 9,
    })
  })
})
