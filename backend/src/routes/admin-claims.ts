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
import crypto from 'node:crypto'
import { MAKERS_COLLECTION, ensureMakerIndexes, makerHandleKey, makerHandleMatch } from '../utils/maker-handle'
import { bareSiteHost } from '../utils/editorial-sites'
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
  createIndex(keys: Record<string, 1>, options: Record<string, unknown>): Promise<unknown>
  countDocuments(filter: Record<string, unknown>): Promise<number>
  find(filter: Record<string, unknown>): {
    project(projection: Record<string, unknown>): { toArray(): Promise<Row[]> }
    sort(order: Record<string, unknown>): {
      skip(n: number): { limit(n: number): { toArray(): Promise<Row[]> } }
    }
  }
  updateOne(
    filter: Record<string, unknown>,
    update: Record<string, unknown>,
  ): Promise<{ matchedCount?: number; modifiedCount?: number }>
  findOne(filter: Record<string, unknown>): Promise<Row | null>
  insertOne(doc: Record<string, unknown>): Promise<unknown>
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

// Changing status and entering the unique index are one database write. Legacy approvals
// without a canonical key are still respected by the existing handle lookup.
const approvalIndexes = new WeakMap<AdminClaimsDb, Promise<boolean>>()
function ensureApprovalIndex(db: AdminClaimsDb): Promise<boolean> {
  const existing = approvalIndexes.get(db)
  if (existing) return existing
  const ready = Promise.resolve().then(() => db.collection('claims').createIndex(
    { approvalHandleKey: 1 },
    { name: 'approved_handle_key', unique: true, partialFilterExpression: { status: 'approved', approvalHandleKey: { $type: 'string' } } },
  )).then(() => true, () => { approvalIndexes.delete(db); return false })
  approvalIndexes.set(db, ready)
  return ready
}

function escapeRegexFragment(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Claims on the same handle, in any spelling. */
async function handleClaims(db: AdminClaimsDb, handle: unknown): Promise<Row[]> {
  return db
    .collection('claims')
    .find({ makerHandle: makerHandleMatch(String(handle ?? '')) })
    .project({ claimId: 1, ownerEmail: 1, domain: 1, status: 1 })
    .toArray()
}

const emailOf = (row: Row) => String(row.ownerEmail ?? '').toLowerCase()

/** One claimant: the same email on the same domain. */
const groupOf = (row: Row) => `${emailOf(row)} ${String(row.domain ?? '').toLowerCase()}`

/**
 * The unchecked claims, by claimant: what one press may reject. A claim start only types the email
 * and domain, so anyone can join a group. A checked claim proved its domain and is never in one.
 */
async function uncheckedGroups(db: AdminClaimsDb): Promise<Map<string, Row[]>> {
  const rows = await db
    .collection('claims')
    .find({ status: 'pending' })
    .project({ claimId: 1, makerHandle: 1, ownerEmail: 1, domain: 1 })
    .toArray()
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    const member = { claimId: row.claimId, makerHandle: row.makerHandle }
    groups.set(groupOf(row), [...(groups.get(groupOf(row)) ?? []), member])
  }
  return groups
}

/** What the editor must see before deciding: rivals, an earlier refusal, an account already open. */
async function decisionContext(db: AdminClaimsDb, claim: Row) {
  const others = (await handleClaims(db, claim.makerHandle)).filter((row) => row.claimId !== claim.claimId)
  const account = await db
    .collection(MAKERS_COLLECTION)
    .findOne({ normalizedHandle: makerHandleKey(String(claim.makerHandle ?? '')) })
  return {
    otherListings: await otherListingHosts(db, claim),
    rivals: others
      .filter((row) => emailOf(row) !== emailOf(claim) && ['pending', 'verified', 'approved'].includes(String(row.status)))
      .map((row) => ({ ownerEmail: row.ownerEmail, domain: row.domain, status: row.status })),
    rejectedBefore: others.some((row) => row.status === 'rejected' && emailOf(row) === emailOf(claim)),
    hasAccount: Boolean(account),
  }
}

/** A withdrawn approval is stored as a rejected claim: already a finished state everywhere. */
async function withdrawApproval(db: AdminClaimsDb, claimId: unknown, note: string) {
  const at = new Date()
  return db
    .collection('claims')
    .updateOne({ claimId, status: 'approved' }, { $set: { status: 'rejected', reviewerNote: note, withdrawnAt: at, updatedAt: at } })
}

/** Hosts of this handle's listings that are not the claimed domain: approving would move them. */
async function otherListingHosts(db: AdminClaimsDb, claim: Row): Promise<string[]> {
  const rows = await db
    .collection('submissions')
    .find({ makerHandle: makerHandleMatch(String(claim.makerHandle ?? '')) })
    .project({ url: 1 })
    .toArray()
  const claimed = bareSiteHost(claim.domain)
  const hosts = rows.map((row) => bareSiteHost(row.url) || String(row.url ?? ''))
  return [...new Set(hosts)].filter((host) => host !== claimed)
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
        const [pending, approved, decided] = await Promise.all([
          // Returned as `pending` for JSON compat with the admin UI; it means
          // awaiting-review = CLAIM_REVIEWABLE_STATUSES (pending + token-verified).
          db.collection('claims').countDocuments({ status: { $in: [...CLAIM_REVIEWABLE_STATUSES] } }),
          db.collection('claims').countDocuments({ status: 'approved' }),
          db.collection('claims').find({ reviewedAt: { $exists: true }, createdAt: { $exists: true } }).project({ createdAt: 1, reviewedAt: 1 }).toArray()
        ])
        const durs = decided
          .map((d) => new Date(d.reviewedAt as Date).valueOf() - new Date(d.createdAt as Date).valueOf())
          .filter((n) => Number.isFinite(n) && n >= 0)
          .sort((a, b) => a - b)
        const medianReviewTimeMs = durs.length === 0 ? null : durs[Math.floor(durs.length / 2)]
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
      const groups = await uncheckedGroups(db)
      const data = await Promise.all(items.map(async (item) => (
        CLAIM_REVIEWABLE_STATUSES.includes(item.status as 'pending' | 'verified')
          ? { ...item, ...(await decisionContext(db, item)), group: item.status === 'pending' ? groups.get(groupOf(item)) ?? [] : [] }
          : item
      )))
      return c.json({ ok: true, data, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } })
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
      const parsed = z.object({ decision: z.enum(['approved', 'rejected']), note: z.string().max(500).optional(), override: z.boolean().optional() }).safeParse(await c.req.json().catch(() => null))
      if (!parsed.success) return c.json({ error: 'invalid_request' }, 400)
      let approvalHandleKey: string | undefined
      if (parsed.data.decision === 'approved') {
        const claim = await db.collection('claims').findOne({ claimId: c.req.param('id') })
        if (claim) {
          // Only a claim that passed its domain check can be approved.
          if (claim.status === 'pending') return c.json({ error: 'not_verified' }, 409)
          approvalHandleKey = makerHandleKey(String(claim.makerHandle ?? ''))
          if (!approvalHandleKey || !(await ensureApprovalIndex(db))) return c.json({ error: 'review_unavailable' }, 503)
          const others = await handleClaims(db, claim.makerHandle)
          if (others.some((row) => row.claimId !== claim.claimId && row.status === 'approved')) {
            return c.json({ error: 'handle_has_approval' }, 409)
          }
          const account = await db
            .collection(MAKERS_COLLECTION)
            .findOne({ normalizedHandle: makerHandleKey(String(claim.makerHandle ?? '')) })
          if (account && String(account.email ?? '').toLowerCase() !== String(claim.ownerEmail ?? '').toLowerCase()) {
            return c.json({ error: 'handle_has_account' }, 409)
          }
          const listings = await otherListingHosts(db, claim)
          if (!account && listings.length > 0 && !parsed.data.override) {
            return c.json({ error: 'handle_has_listings', listings }, 409)
          }
        }
      }
      if (parsed.data.decision === 'approved' && !approvalHandleKey) return c.json({ error: 'not_found' }, 404)
      // One instant for both fields: approval is the initial pass (GOAL-14).
      const reviewedAt = new Date()
      const res = await db.collection('claims').updateOne(
        {
          claimId: c.req.param('id'),
          status: { $in: parsed.data.decision === 'approved' ? ['verified'] : [...CLAIM_REVIEWABLE_STATUSES] },
        },
        {
          $set: {
            status: parsed.data.decision,
            reviewerNote: parsed.data.note ?? null,
            reviewedAt,
            ...(parsed.data.decision === 'approved' ? { lastPassAt: reviewedAt, approvalHandleKey } : {}),
          },
        }
      )
      if (res.matchedCount === 0) return c.json({ error: 'not_found' }, 404)
      if (parsed.data.decision === 'approved') {
        // Approving one claimant refuses the others still waiting on this handle.
        const claim = await db.collection('claims').findOne({ claimId: c.req.param('id') })
        const rivals = claim ? (await handleClaims(db, claim.makerHandle)).filter((row) => emailOf(row) !== emailOf(claim)) : []
        for (const rival of rivals) {
          await db.collection('claims').updateOne(
            { claimId: rival.claimId, status: { $in: ['pending', 'verified', 'failed'] } },
            { $set: { status: 'rejected', reviewerNote: 'Another claim on this handle was approved', reviewedAt } },
          )
        }
      }
      return c.json({ ok: true })
    } catch (err) {
      const writeError = err as { code?: number; keyPattern?: Record<string, unknown> } | null
      if (writeError?.code === 11000 && (writeError.keyPattern?.approvalHandleKey === 1 || writeError.keyPattern?.makerHandle === 1)) {
        return c.json({ error: 'handle_has_approval' }, 409)
      }
      apiLogger.error('Admin claim review error', { error: err instanceof Error ? err.message : 'Unknown error' })
      return c.json({ error: 'server_error' }, 500)
    }
  })

  // Rejects the unchecked claims of one claimant: only those the editor was shown, and only while
  // each is still unchecked, so one checked or decided meanwhile is not touched.
  router.post('/admin/claims/:id/reject-group', requireAdmin, async (c) => {
    const parsed = z
      .object({ claimIds: z.array(z.string().max(64)).min(1).max(500) })
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'invalid_request' }, 400)
    try {
      const db = await resolveDb()
      const anchor = await db.collection('claims').findOne({ claimId: c.req.param('id') })
      if (!anchor) return c.json({ error: 'not_found' }, 404)
      const shown = new Set<unknown>(parsed.data.claimIds)
      const reviewedAt = new Date()
      let rejected = 0
      for (const { claimId } of (await uncheckedGroups(db)).get(groupOf(anchor)) ?? []) {
        if (!shown.has(claimId)) continue
        const res = (await db.collection('claims').updateOne(
          { claimId, status: 'pending' },
          { $set: { status: 'rejected', reviewerNote: 'Rejected with the other claims from this claimant', reviewedAt } },
        )) as { matchedCount: number }
        rejected += res.matchedCount
      }
      return c.json({ ok: true, rejected })
    } catch (err) {
      apiLogger.error('Admin claim group reject error', { error: err instanceof Error ? err.message : 'Unknown error' })
      return c.json({ error: 'server_error' }, 500)
    }
  })

  router.post('/admin/claims/:id/withdraw', requireAdmin, async (c) => {
    try {
      const db = await resolveDb()
      const res = await withdrawApproval(db, c.req.param('id'), 'Approval withdrawn')
      if (res.matchedCount === 0) return c.json({ error: 'not_approved' }, 409)
      return c.json({ ok: true })
    } catch (err) {
      apiLogger.error('Admin claim withdraw error', { error: err instanceof Error ? err.message : 'Unknown error' })
      return c.json({ error: 'server_error' }, 500)
    }
  })

  // Give a handle to an email: for a maker locked out, or one whose handle someone else took.
  router.post('/admin/makers', requireAdmin, async (c) => {
    const parsed = z
      .object({ handle: z.string().trim().min(1).max(64), email: z.string().trim().email().max(254), replace: z.boolean().optional() })
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'invalid_request' }, 400)
    try {
      const db = await resolveDb()
      if (!(await ensureMakerIndexes(db))) return c.json({ error: 'signin_unavailable' }, 503)
      const makers = db.collection(MAKERS_COLLECTION)
      const handle = parsed.data.handle.replace(/^@+/, '')
      const normalizedHandle = makerHandleKey(handle)
      const email = parsed.data.email.toLowerCase()
      const held = await makers.findOne({ normalizedHandle })
      const byEmail = await makers.findOne({ email })
      if (byEmail && byEmail.normalizedHandle !== normalizedHandle) {
        return c.json({ error: 'email_in_use' }, 409)
      }
      if (held && held.email !== email && !parsed.data.replace) {
        return c.json({ error: 'handle_has_account' }, 409)
      }
      // Give no approval away before the account write exists: a failed insert or
      // update must leave the old owner's claim untouched. If the process stops
      // after the account write, a retry repeats these conditional withdrawals.
      const rivalClaims = await handleClaims(db, handle)
      const now = new Date()
      // Keys of listings made before this moment prove, show, edit and sponsor nothing.
      if (!held) {
        const makerId = crypto.randomBytes(12).toString('hex')
        await makers.insertOne({
          makerId, handle, normalizedHandle, email, keysVoidBefore: now, verifiedAt: now, createdAt: now, updatedAt: now,
        })
      } else if (held.email === email) {
        await makers.updateOne({ normalizedHandle }, { $set: { keysVoidBefore: now, updatedAt: now } })
      } else {
        const previous = (Array.isArray(held.previousOwners) ? held.previousOwners : []) as Row[]
        // Undoing a move gives the earlier owner their account id back, and with it their reviews.
        const returning = [...previous].reverse().find((owner) => owner.email === email)
        await makers.updateOne(
          { normalizedHandle },
          {
            $set: {
              email,
              makerId: returning?.makerId ?? crypto.randomBytes(12).toString('hex'),
              keysVoidBefore: now,
              updatedAt: now,
              // The new version ends every sign-in the previous owner holds.
              sessionVersion: Number(held.sessionVersion ?? 0) + 1,
              // What a wrong replacement is undone from.
              previousOwners: [...previous, { email: held.email, makerId: held.makerId, replacedAt: now }],
            },
          },
        )
      }
      // Giving the handle settles it only after its account row is safely stored.
      for (const claim of rivalClaims) {
        if (claim.status === 'approved' && emailOf(claim) !== email) {
          await withdrawApproval(db, claim.claimId, 'The handle was given to another email')
        }
      }
      // Sponsor orders still open on this handle, for the editor to look at.
      const orders = await db
        .collection('slot_orders')
        .find({ makerHandle: makerHandleMatch(handle), status: { $in: ['created', 'paid'] } })
        .project({ orderId: 1, slot: 1, date: 1, status: 1, email: 1, _id: 0 })
        .toArray()
      const today = now.toISOString().slice(0, 10)
      const openSponsorOrders = orders.filter((order) => String(order.date ?? '') >= today)
      apiLogger.info('Maker handle assigned by admin', { normalizedHandle })
      return c.json({ ok: true, openSponsorOrders })
    } catch (err) {
      apiLogger.error('Admin maker assign error', { error: err instanceof Error ? err.message : 'Unknown error' })
      return c.json({ error: 'server_error' }, 500)
    }
  })

  return router
}

export default createAdminClaimsRouter()
