/**
 * The maker-claim review queue (P1, C2: human review), extracted from `routes/admin.ts`
 * so it is testable with a fake db like `routes/admin-reviews.ts` (F4, 2026-12-11).
 *
 * Handlers moved verbatim: same validation, pagination, median math and escaping.
 * The only structural change is db resolution (`deps.db`, defaulting to the lazy
 * production connection) — mirroring `createAdminReviewsRouter`.
 *
 * A claim whose token passed the auto-check sits in status `verified`
 * (`routes/claim.ts:296`, "in manual review"), not `pending`. The reviewable set is
 * therefore pending + verified: see CLAIM_REVIEWABLE_STATUSES.
 */
import { Hono } from 'hono'
import type { Filter } from 'mongodb'
import { z } from 'zod'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import { verifyAdminToken } from './admin'
import {
  recheckApprovedClaims,
  type RecheckClaimsDb,
  type RecheckResult,
} from '../jobs/recheck-claims'

type Row = Record<string, unknown>

type ClaimDoc = {
  claimId: string
  makerHandle: string
  domain: string
  method: string
  status: string
  createdAt?: Date
  reviewedAt?: Date
  [key: string]: unknown
}

/** The slice of the driver these routes need, so a test can pass a fake. */
export interface AdminClaimsCollection {
  countDocuments(filter: Record<string, unknown>): Promise<number>
  find(filter: Record<string, unknown>): {
    project?(projection: Record<string, unknown>): { toArray(): Promise<Row[]> }
    sort(order: Record<string, unknown>): {
      skip(n: number): { limit(n: number): { toArray(): Promise<Row[]> } }
    }
  }
  aggregate<T = Row>(pipeline: Record<string, unknown>[]): {
    toArray(): Promise<T[]>
  }
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
  ): Promise<{ matchedCount?: number; modifiedCount?: number }>
}

export interface AdminClaimsDb {
  collection(name: string): AdminClaimsCollection
}

/**
 * Statuses an editor may still decide. `pending` = token not yet checked;
 * `verified` = token passed the auto-check and awaits manual review
 * (`routes/claim.ts:296`). Terminal states (`approved`/`rejected`) are never
 * reviewable again. One source for the approve filter and the stats count,
 * so the two cannot drift apart.
 */
export const CLAIM_REVIEWABLE_STATUSES = ['pending', 'verified'] as const

export interface AdminClaimsDeps {
  db?: () => Promise<AdminClaimsDb>
  verifyAdminToken?: typeof verifyAdminToken
  /** The GOAL-14 recheck flush; injectable so the endpoint test needs no network. */
  recheck?: (db: AdminClaimsDb) => Promise<RecheckResult>
}

async function defaultDb(): Promise<AdminClaimsDb> {
  const env = validateEnv()
  await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
  return getDb() as unknown as AdminClaimsDb
}

function escapeRegexFragment(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function buildClaimsMedianReviewTimePipeline(): Record<string, unknown>[] {
  return [
    // Matches the partial index { reviewedAt: 1, createdAt: 1 } (partialFilterExpression: { reviewedAt: { $exists: true } })
    // so pending claims are never scanned.
    { $match: { reviewedAt: { $exists: true }, createdAt: { $exists: true } } },
    {
      $project: {
        _id: 0,
        reviewedDate: { $convert: { input: '$reviewedAt', to: 'date', onError: null, onNull: null } },
        createdDate: { $convert: { input: '$createdAt', to: 'date', onError: null, onNull: null } },
      },
    },
    { $match: { reviewedDate: { $ne: null }, createdDate: { $ne: null } } },
    { $project: { durationMs: { $subtract: ['$reviewedDate', '$createdDate'] } } },
    { $match: { durationMs: { $gte: 0 } } },
    // Exact server-side median selection matching durs[Math.floor(durs.length / 2)]
    // without accumulating all durations into a single BSON array.
    {
      $setWindowFields: {
        sortBy: { durationMs: 1 },
        output: {
          rank: { $documentNumber: {} },
          total: { $count: {} },
        },
      },
    },
    {
      $match: {
        $expr: {
          $eq: ['$rank', { $add: [{ $floor: { $divide: ['$total', 2] } }, 1] }],
        },
      },
    },
    { $limit: 1 },
    { $project: { _id: 0, medianReviewTimeMs: '$durationMs' } },
  ]
}

export function extractMedianReviewTimeMs(
  rows: ReadonlyArray<{ medianReviewTimeMs?: unknown }>
): number | null {
  const value = rows[0]?.medianReviewTimeMs
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

export function createAdminClaimsRouter(deps: AdminClaimsDeps = {}): Hono {
  const router = new Hono()
  const resolveDb = deps.db ?? defaultDb
  const requireAdmin = deps.verifyAdminToken ?? verifyAdminToken
  const runRecheck =
    deps.recheck ??
    ((db: AdminClaimsDb) => recheckApprovedClaims(db as unknown as RecheckClaimsDb))

  router.get('/admin/claims', requireAdmin, async (c) => {
    try {
      const db = await resolveDb()
      const page = Math.max(1, Number.parseInt(c.req.query('page') ?? '1', 10) || 1)
      const limit = Math.max(1, Math.min(Number.parseInt(c.req.query('limit') ?? '50', 10) || 50, 200))
      const skip = (page - 1) * limit
      const search = (c.req.query('search') ?? '').trim()
      const method = (c.req.query('method') ?? '').trim()
      const status = (c.req.query('status') ?? '').trim()
      if (c.req.query('stats') === '1') {
        const claims = db.collection('claims')
        const [pending, approved, medianRows] = await Promise.all([
          // Returned as `pending` for JSON compat with the admin UI; it means
          // awaiting-review = CLAIM_REVIEWABLE_STATUSES (pending + token-verified).
          claims.countDocuments({ status: { $in: [...CLAIM_REVIEWABLE_STATUSES] } }),
          claims.countDocuments({ status: 'approved' }),
          claims.aggregate<{ medianReviewTimeMs: number | null }>(buildClaimsMedianReviewTimePipeline()).toArray(),
        ])
        const medianReviewTimeMs = extractMedianReviewTimeMs(medianRows)
        return c.json({ ok: true, stats: { pending, approved, medianReviewTimeMs } })
      }
      const filter: Filter<ClaimDoc> = {}
      if (search) filter.makerHandle = { $regex: escapeRegexFragment(search), $options: 'i' }
      if (method) filter.method = method
      // `awaiting` is the reviewable scope the stats `pending` count already
      // totals (CLAIM_REVIEWABLE_STATUSES above): the admin queue's default
      // view filters by it, so the stat and the visible total cannot diverge.
      // Exact status values keep their exact meaning.
      if (status === 'awaiting') filter.status = { $in: [...CLAIM_REVIEWABLE_STATUSES] }
      else if (status) filter.status = status
      const total = await db.collection('claims').countDocuments(filter)
      const items = await db.collection('claims').find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).toArray()
      return c.json({ ok: true, data: items, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } })
    } catch (err) {
      apiLogger.error('Admin claims fetch error', { error: err instanceof Error ? err.message : 'Unknown error' })
      return c.json({ error: 'server_error' }, 500)
    }
  })

  // GOAL-14 recheck flush (registered before `/:id` so the static segment wins):
  // the admin endpoint is the scheduler for `jobs/recheck-claims.ts`.
  router.post('/admin/claims/recheck', requireAdmin, async (c) => {
    try {
      const db = await resolveDb()
      const result = await runRecheck(db)
      return c.json({ ok: true, ...result })
    } catch (err) {
      apiLogger.error('Admin claims recheck error', { error: err instanceof Error ? err.message : 'Unknown error' })
      return c.json({ error: 'server_error' }, 500)
    }
  })

  router.post('/admin/claims/:id', requireAdmin, async (c) => {
    try {
      const db = await resolveDb()
      const parsed = z.object({ decision: z.enum(['approved', 'rejected']), note: z.string().max(500).optional() }).safeParse(await c.req.json().catch(() => null))
      if (!parsed.success) return c.json({ error: 'invalid_request' }, 400)
      // One instant for both fields: approval is the initial pass (GOAL-14).
      const reviewedAt = new Date()
      const res = await db.collection('claims').updateOne(
        { claimId: c.req.param('id'), status: { $in: [...CLAIM_REVIEWABLE_STATUSES] } },
        {
          $set: {
            status: parsed.data.decision,
            reviewerNote: parsed.data.note ?? null,
            reviewedAt,
            ...(parsed.data.decision === 'approved' ? { lastPassAt: reviewedAt } : {}),
          },
        }
      )
      if (res.matchedCount === 0) return c.json({ error: 'not_found' }, 404)
      return c.json({ ok: true })
    } catch (err) {
      apiLogger.error('Admin claim review error', { error: err instanceof Error ? err.message : 'Unknown error' })
      return c.json({ error: 'server_error' }, 500)
    }
  })

  return router
}

export default createAdminClaimsRouter()
