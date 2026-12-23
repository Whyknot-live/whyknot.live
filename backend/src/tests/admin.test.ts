import { describe, it, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { MongoClient } from 'mongodb'
import { sign } from 'hono/jwt'
import adminRouter from '../routes/admin'
import adminClaimsRouter from '../routes/admin-claims'
import { connectMongo, closeMongo } from '../utils/mongo'

type Doc = Record<string, unknown>

function matchesFilter(doc: Doc, filter: Doc): boolean {
  for (const [key, condition] of Object.entries(filter)) {
    const val = doc[key]
    if (condition && typeof condition === 'object' && !Array.isArray(condition) && !(condition instanceof Date)) {
      const ops = condition as Record<string, unknown>
      if ('$regex' in ops) {
        const re = new RegExp(String(ops.$regex), String(ops.$options ?? ''))
        if (typeof val !== 'string' || !re.test(val)) return false
      }
      if ('$gte' in ops) {
        const threshold = ops.$gte instanceof Date ? ops.$gte.getTime() : Number(ops.$gte)
        const current = val instanceof Date ? val.getTime() : Number(val)
        if (!Number.isFinite(current) || current < threshold) return false
      }
      if ('$exists' in ops) {
        const exists = val !== undefined
        if (Boolean(ops.$exists) !== exists) return false
      }
    } else if (Array.isArray(val)) {
      if (!val.includes(condition)) return false
    } else if (val !== condition) {
      return false
    }
  }
  return true
}

function sortDocs(docs: Doc[], sortSpec: Record<string, 1 | -1>): Doc[] {
  const entries = Object.entries(sortSpec)
  return [...docs].sort((a, b) => {
    for (const [field, dir] of entries) {
      const av = a[field]
      const bv = b[field]
      const aVal = av instanceof Date ? av.getTime() : av
      const bVal = bv instanceof Date ? bv.getTime() : bv
      if (aVal === bVal) continue
      if (aVal === undefined || aVal === null) return 1
      if (bVal === undefined || bVal === null) return -1
      if (aVal < bVal) return -1 * dir
      if (aVal > bVal) return 1 * dir
    }
    return 0
  })
}

function runPipeline(inputDocs: Doc[], pipeline: Doc[]): Doc[] {
  let docs = [...inputDocs]
  for (const stage of pipeline) {
    if ('$match' in stage) {
      docs = docs.filter((d) => matchesFilter(d, stage.$match as Doc))
    } else if ('$sort' in stage) {
      docs = sortDocs(docs, stage.$sort as Record<string, 1 | -1>)
    } else if ('$skip' in stage) {
      docs = docs.slice(Number(stage.$skip))
    } else if ('$limit' in stage) {
      docs = docs.slice(0, Number(stage.$limit))
    } else if ('$count' in stage) {
      const field = String(stage.$count)
      docs = docs.length === 0 ? [] : [{ [field]: docs.length }]
    } else if ('$unwind' in stage) {
      const path = String(stage.$unwind).replace(/^\$/, '')
      const unwound: Doc[] = []
      for (const doc of docs) {
        const arr = doc[path]
        if (Array.isArray(arr)) {
          for (const item of arr) {
            unwound.push({ ...doc, [path]: item })
          }
        }
      }
      docs = unwound
    } else if ('$group' in stage) {
      const spec = stage.$group as Doc
      const idPath = String(spec._id).replace(/^\$/, '')
      const groups = new Map<unknown, number>()
      for (const doc of docs) {
        const key = doc[idPath]
        groups.set(key, (groups.get(key) ?? 0) + 1)
      }
      docs = Array.from(groups.entries()).map(([k, count]) => ({ _id: k, count }))
    } else if ('$project' in stage) {
      const spec = stage.$project as Record<string, unknown>
      docs = docs.map((doc) => {
        const out: Doc = {}
        for (const [key, val] of Object.entries(spec)) {
          if (val === 0) continue
          if (val === 1) {
            out[key] = doc[key]
          } else if (typeof val === 'string' && val.startsWith('$')) {
            out[key] = doc[val.slice(1)]
          }
        }
        return out
      })
    } else if ('$facet' in stage) {
      const facets = stage.$facet as Record<string, Doc[]>
      const result: Doc = {}
      for (const [name, subPipeline] of Object.entries(facets)) {
        result[name] = runPipeline(docs, subPipeline)
      }
      docs = [result]
    }
  }
  return docs
}

type MockCollection = {
  aggregateCalls: Doc[][]
  findCalls: Doc[]
  countDocumentsCalls: Doc[]
  createIndexCalls: Array<{ spec: Doc; options?: Doc }>
  aggregate: (pipeline: Doc[]) => { toArray: () => Promise<Doc[]> }
  find: (filter?: Doc) => {
    sort: (spec: Record<string, 1 | -1>) => {
      skip: (n: number) => { limit: (l: number) => { toArray: () => Promise<Doc[]> } }
      limit: (l: number) => { toArray: () => Promise<Doc[]> }
      toArray: () => Promise<Doc[]>
    }
    toArray: () => Promise<Doc[]>
  }
  countDocuments: (filter?: Doc) => Promise<number>
  createIndex: (spec: Doc, options?: Doc) => Promise<string>
  indexes: () => Promise<Array<{ name: string }>>
}

function createMockCollection(docs: Doc[]): MockCollection {
  const aggregateCalls: Doc[][] = []
  const findCalls: Doc[] = []
  const countDocumentsCalls: Doc[] = []
  const createIndexCalls: Array<{ spec: Doc; options?: Doc }> = []

  return {
    aggregateCalls,
    findCalls,
    countDocumentsCalls,
    createIndexCalls,
    aggregate(pipeline: Doc[]) {
      aggregateCalls.push(pipeline)
      return {
        async toArray() {
          return runPipeline(docs, pipeline)
        },
      }
    },
    find(filter: Doc = {}) {
      findCalls.push(filter)
      const filtered = docs.filter((d) => matchesFilter(d, filter))
      return {
        sort(spec: Record<string, 1 | -1>) {
          const sorted = sortDocs(filtered, spec)
          return {
            skip(n: number) {
              return {
                limit(l: number) {
                  return {
                    async toArray() {
                      return sorted.slice(n, n + l)
                    },
                  }
                },
              }
            },
            limit(l: number) {
              return {
                async toArray() {
                  return sorted.slice(0, l)
                },
              }
            },
            async toArray() {
              return sorted
            },
          }
        },
        async toArray() {
          return filtered
        },
      }
    },
    async countDocuments(filter: Doc = {}) {
      countDocumentsCalls.push(filter)
      return docs.filter((d) => matchesFilter(d, filter)).length
    },
    async createIndex(spec: Doc, options?: Doc) {
      createIndexCalls.push({ spec, options })
      return 'mock_index'
    },
    async indexes() {
      return []
    },
  }
}

const TEST_JWT_SECRET = 'test-admin-jwt-secret-key-at-least-32-chars'
const TEST_BCRYPT_HASH = `$2b$10$${'a'.repeat(53)}`

describe('Admin read routes ($facet consolidation & indexes)', () => {
  let savedEnv: Record<string, string | undefined>
  let collections: Map<string, MockCollection>
  let origConnect: typeof MongoClient.prototype.connect
  let origDb: typeof MongoClient.prototype.db
  let origClose: typeof MongoClient.prototype.close
  let adminCookie: string

  function setCollectionData(name: string, docs: Doc[]) {
    collections.set(name, createMockCollection(docs))
  }

  function getCollectionSpy(name: string): MockCollection {
    let col = collections.get(name)
    if (!col) {
      col = createMockCollection([])
      collections.set(name, col)
    }
    return col
  }

  beforeEach(async () => {
    savedEnv = {
      MONGODB_URI: process.env.MONGODB_URI,
      MONGODB_DB: process.env.MONGODB_DB,
      ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
      ADMIN_JWT_SECRET: process.env.ADMIN_JWT_SECRET,
    }
    process.env.MONGODB_URI = 'mongodb://localhost:27017'
    process.env.MONGODB_DB = 'whyknot_test'
    process.env.ADMIN_PASSWORD_HASH = TEST_BCRYPT_HASH
    process.env.ADMIN_JWT_SECRET = TEST_JWT_SECRET

    collections = new Map()
    const mockDb = {
      admin: () => ({ ping: async () => ({ ok: 1 }) }),
      collection: (name: string) => getCollectionSpy(name),
    }

    origConnect = MongoClient.prototype.connect
    origDb = MongoClient.prototype.db
    origClose = MongoClient.prototype.close

    MongoClient.prototype.connect = async function (this: MongoClient) {
      return this
    }
    MongoClient.prototype.db = (() => mockDb) as unknown as typeof MongoClient.prototype.db
    MongoClient.prototype.close = async () => {}

    const token = await sign(
      { sub: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 },
      TEST_JWT_SECRET
    )
    adminCookie = `adminToken=${token}`
  })

  afterEach(async () => {
    await closeMongo()
    MongoClient.prototype.connect = origConnect
    MongoClient.prototype.db = origDb
    MongoClient.prototype.close = origClose
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) delete process.env[key]
      else process.env[key] = val
    }
  })

  it('GET /admin/stats runs 1 $facet aggregate query and preserves response schema', async () => {
    const now = Date.now()
    setCollectionData('waitlist', [
      { email: 'a@example.com', interests: ['ai', 'saas'], createdAt: new Date(now - 2 * 60 * 60 * 1000) },
      { email: 'b@example.com', interests: ['ai'], createdAt: new Date(now - 3 * 24 * 60 * 60 * 1000) },
      { email: 'c@example.com', interests: ['devtools'], createdAt: new Date(now - 14 * 24 * 60 * 60 * 1000) },
    ])

    const res = await adminRouter.request('/admin/stats', {
      headers: { Cookie: adminCookie },
    })
    assert.strictEqual(res.status, 200)
    const body = await res.json() as {
      ok: boolean
      stats: { total: number; last24h: number; last7days: number; interests: Array<{ name: string; count: number }> }
    }

    assert.strictEqual(body.ok, true)
    assert.strictEqual(body.stats.total, 3)
    assert.strictEqual(body.stats.last24h, 1)
    assert.strictEqual(body.stats.last7days, 2)
    assert.deepStrictEqual(body.stats.interests[0], { name: 'ai', count: 2 })
    assert.strictEqual(body.stats.interests.length, 3)

    const waitlistCol = getCollectionSpy('waitlist')
    assert.strictEqual(waitlistCol.aggregateCalls.length, 1)
    assert.strictEqual(waitlistCol.countDocumentsCalls.length, 0)
    assert.strictEqual(waitlistCol.findCalls.length, 0)
  })

  it('GET /admin/stats returns zero defaults on empty waitlist', async () => {
    setCollectionData('waitlist', [])

    const res = await adminRouter.request('/admin/stats', {
      headers: { Cookie: adminCookie },
    })
    assert.strictEqual(res.status, 200)
    const body = await res.json()
    assert.deepStrictEqual(body, {
      ok: true,
      stats: { total: 0, last24h: 0, last7days: 0, interests: [] },
    })
  })

  it('GET /admin/waitlist (JSON) runs 1 $facet aggregate query with filter, sort, and pagination', async () => {
    const t1 = new Date('2026-01-01T00:00:00Z')
    const t2 = new Date('2026-01-02T00:00:00Z')
    const t3 = new Date('2026-01-03T00:00:00Z')
    setCollectionData('waitlist', [
      { email: 'alice@example.com', interests: ['ai'], createdAt: t1 },
      { email: 'bob@example.com', interests: ['ai', 'saas'], createdAt: t2 },
      { email: 'charlie@other.com', interests: ['saas'], createdAt: t3 },
    ])

    const res = await adminRouter.request('/admin/waitlist?page=1&limit=1&interest=ai&sort=createdAt&order=desc', {
      headers: { Cookie: adminCookie },
    })
    assert.strictEqual(res.status, 200)
    const body = await res.json() as {
      ok: boolean
      data: Array<{ email: string }>
      pagination: { page: number; limit: number; total: number; pages: number }
      filters: { search: string; interest: string; sort: string; order: string }
    }

    assert.strictEqual(body.ok, true)
    assert.strictEqual(body.data.length, 1)
    assert.strictEqual(body.data[0].email, 'bob@example.com')
    assert.deepStrictEqual(body.pagination, { page: 1, limit: 1, total: 2, pages: 2 })
    assert.deepStrictEqual(body.filters, { search: '', interest: 'ai', sort: 'createdAt', order: 'desc' })

    const waitlistCol = getCollectionSpy('waitlist')
    assert.strictEqual(waitlistCol.aggregateCalls.length, 1)
    assert.strictEqual(waitlistCol.countDocumentsCalls.length, 0)
    assert.strictEqual(waitlistCol.findCalls.length, 0)
  })

  it('GET /admin/waitlist?format=csv runs 1 find query and skips countDocuments', async () => {
    setCollectionData('waitlist', [
      { email: 'alice@example.com', interests: ['ai', 'saas'], createdAt: new Date('2026-01-02T00:00:00Z') },
      { email: 'bob@example.com', interests: ['devtools'], createdAt: new Date('2026-01-01T00:00:00Z') },
    ])

    const res = await adminRouter.request('/admin/waitlist?format=csv', {
      headers: { Cookie: adminCookie },
    })
    assert.strictEqual(res.status, 200)
    assert.ok((res.headers.get('content-type') ?? '').includes('text/csv'))
    const csv = await res.text()
    assert.ok(csv.includes('"Position","Email","Interests","Joined"'))
    assert.ok(csv.includes('1,"alice@example.com","ai; saas","2026-01-02T00:00:00.000Z"'))
    assert.ok(csv.includes('2,"bob@example.com","devtools","2026-01-01T00:00:00.000Z"'))

    const waitlistCol = getCollectionSpy('waitlist')
    assert.strictEqual(waitlistCol.findCalls.length, 1)
    assert.strictEqual(waitlistCol.countDocumentsCalls.length, 0)
    assert.strictEqual(waitlistCol.aggregateCalls.length, 0)
  })

  it('GET /admin/claims (list mode) runs 1 $facet aggregate query and preserves pagination', async () => {
    setCollectionData('claims', [
      { claimId: 'c1', makerHandle: 'alice', domain: 'a.io', method: 'dns', status: 'pending', createdAt: new Date('2026-01-01T00:00:00Z') },
      { claimId: 'c2', makerHandle: 'alice_dev', domain: 'b.io', method: 'dns', status: 'approved', createdAt: new Date('2026-01-02T00:00:00Z') },
      { claimId: 'c3', makerHandle: 'bob', domain: 'c.io', method: 'meta', status: 'pending', createdAt: new Date('2026-01-03T00:00:00Z') },
    ])

    const res = await adminClaimsRouter.request('/admin/claims?search=alice&method=dns&page=1&limit=1', {
      headers: { Cookie: adminCookie },
    })
    assert.strictEqual(res.status, 200)
    const body = await res.json() as {
      ok: boolean
      data: Array<{ claimId: string }>
      pagination: { page: number; limit: number; total: number; pages: number }
    }

    assert.strictEqual(body.ok, true)
    assert.strictEqual(body.data.length, 1)
    assert.strictEqual(body.data[0].claimId, 'c2')
    assert.deepStrictEqual(body.pagination, { page: 1, limit: 1, total: 2, pages: 2 })

    const claimsCol = getCollectionSpy('claims')
    assert.strictEqual(claimsCol.aggregateCalls.length, 1)
    assert.strictEqual(claimsCol.countDocumentsCalls.length, 0)
    assert.strictEqual(claimsCol.findCalls.length, 0)
  })

  it('GET /admin/submissions runs 1 $facet aggregate query and returns statusCounts alongside queued', async () => {
    setCollectionData('submissions', [
      { slug: 's1', url: 'https://s1.io', name: 'S1', status: 'queued', createdAt: new Date('2026-01-01T00:00:00Z') },
      { slug: 's2', url: 'https://s2.io', name: 'S2', status: 'queued', createdAt: new Date('2026-01-02T00:00:00Z') },
      { slug: 's3', url: 'https://s3.io', name: 'S3', status: 'approved', createdAt: new Date('2026-01-03T00:00:00Z') },
      { slug: 's4', url: 'https://s4.io', name: 'S4', status: 'changes_requested', createdAt: new Date('2026-01-04T00:00:00Z') },
      { slug: 's5', url: 'https://s5.io', name: 'S5', status: 'rejected', createdAt: new Date('2026-01-05T00:00:00Z') },
    ])

    const res = await adminRouter.request('/admin/submissions?status=approved&page=1&limit=10', {
      headers: { Cookie: adminCookie },
    })
    assert.strictEqual(res.status, 200)
    const body = await res.json() as {
      ok: boolean
      data: Array<{ slug: string }>
      pagination: { page: number; limit: number; total: number; pages: number }
      queued: number
      statusCounts: { queued: number; approved: number; changes_requested: number; rejected: number }
    }

    assert.strictEqual(body.ok, true)
    assert.deepStrictEqual(body.data.map((d) => d.slug), ['s3'])
    assert.deepStrictEqual(body.pagination, { page: 1, limit: 10, total: 1, pages: 1 })
    assert.strictEqual(body.queued, 2)
    assert.deepStrictEqual(body.statusCounts, {
      queued: 2,
      approved: 1,
      changes_requested: 1,
      rejected: 1,
    })

    const submissionsCol = getCollectionSpy('submissions')
    assert.strictEqual(submissionsCol.aggregateCalls.length, 1)
    assert.strictEqual(submissionsCol.countDocumentsCalls.length, 0)
    assert.strictEqual(submissionsCol.findCalls.length, 0)
  })

  it('connectMongo registers background indexes on waitlist, submissions, and claims', async () => {
    await connectMongo('mongodb://localhost:27017', 'whyknot_test')

    const hasIndex = (calls: Array<{ spec: Doc; options?: Doc }>, spec: Doc) =>
      calls.some(
        (c) =>
          JSON.stringify(c.spec) === JSON.stringify(spec) &&
          c.options?.background === true
      )

    const waitlistIndexes = getCollectionSpy('waitlist').createIndexCalls
    const submissionsIndexes = getCollectionSpy('submissions').createIndexCalls
    const claimsIndexes = getCollectionSpy('claims').createIndexCalls

    assert.strictEqual(hasIndex(waitlistIndexes, { createdAt: -1 }), true)
    assert.strictEqual(hasIndex(waitlistIndexes, { interests: 1 }), true)
    assert.strictEqual(hasIndex(submissionsIndexes, { createdAt: -1 }), true)
    assert.strictEqual(hasIndex(submissionsIndexes, { status: 1, createdAt: -1 }), true)
    assert.strictEqual(hasIndex(claimsIndexes, { createdAt: -1 }), true)
  })
})
