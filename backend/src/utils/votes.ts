/**
 * The vote record: one row per (launch, voter handle), with a keyed inbox identity.
 *
 * Nothing here stores a token or another plain email address. A sign-in rotates, so a vote keyed
 * by the token would let the same person vote again after every rotation. The account handle keeps
 * old votes working; the inbox hash joins aliases of the same inbox without storing its address.
 *
 * A vote an editor removes as fake keeps its row, marked with when and why. The row still holds
 * the person's one place on that launch, so a removed vote cannot be cast again.
 */
import crypto from 'node:crypto'
import { bareSiteHost } from './editorial-sites'
import { makerHandleKey } from './maker-handle'

export const LAUNCH_VOTES_COLLECTION = 'launch_votes'
export const CLAIMS_COLLECTION = 'claims'

/** The rows that count. */
export const COUNTED_VOTE = { removedAt: { $exists: false } }

export function voterKey(makerHandle: string): string | null {
    const handle = makerHandle.trim().toLowerCase()
    return handle.length > 0 ? handle : null
}

/** One canonical inbox: plus tags never make another voter, and Gmail dots do not either. */
export function inboxKey(email: string): string {
    const normalized = email.trim().toLowerCase()
    const at = normalized.lastIndexOf('@')
    if (at < 0) return normalized
    let local = normalized.slice(0, at).split('+', 1)[0]
    let domain = normalized.slice(at + 1)
    if (domain === 'gmail.com' || domain === 'googlemail.com') {
        local = local.replace(/\./g, '')
        domain = 'gmail.com'
    }
    // An address that is only a tag has no name to join on, so it stands for itself.
    return local ? `${local}@${domain}` : normalized
}

/** The keyed hash is safe to keep on a vote; a second plain address is not. */
export function inboxHash(email: string, secret: string): string {
    return crypto.createHmac('sha256', secret).update(inboxKey(email)).digest('hex')
}

/** A stored count, never NaN and never below zero. */
export function voteCount(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
}

export type Voter = { makerId: string; makerHandle: string; email: string }

/**
 * Whether the voter made this launch: they sent it in while signed in, it carries their handle,
 * or an editor approved their claim on its website.
 */
export async function isOwnLaunch(
    claims: { findOne(filter: Record<string, unknown>): Promise<unknown> },
    launch: Record<string, unknown>,
    voter: Voter
): Promise<boolean> {
    if (launch.submittedBy === voter.makerId) return true
    if (makerHandleKey(String(launch.makerHandle ?? '')) === makerHandleKey(voter.makerHandle)) return true
    const domain = bareSiteHost(launch.url)
    if (!domain) return false
    // Claims from before accounts existed carry the owner's email and no account.
    const claim = await claims.findOne({
        status: 'approved',
        domain,
        $or: [
            { makerId: voter.makerId },
            { makerId: { $exists: false }, ownerEmail: voter.email.trim().toLowerCase() },
        ],
    })
    return claim !== null
}

/** The signed-in account a claim is checked against. */
export type AuthenticatedVoter = {
    voterHandle: string
    makerId: string
    email: string
}

/**
 * Whether a claim is this account's own approved one. Used for the verified mark on a review.
 *
 * It must carry the same handle and belong to the same account: by account id, or for a claim
 * made before accounts existed, by its owner's email.
 */
export function isApprovedClaim(
    row: { status?: unknown; makerHandle?: unknown; makerId?: unknown; ownerEmail?: unknown } | null | undefined,
    voter: AuthenticatedVoter
): boolean {
    if (!row || row.status !== 'approved') return false
    if (typeof row.makerHandle !== 'string' || row.makerHandle.trim().toLowerCase() !== voter.voterHandle) {
        return false
    }
    const claimMakerId = typeof row.makerId === 'string' ? row.makerId.trim() : ''
    if (claimMakerId) {
        return claimMakerId === voter.makerId
    }
    const claimEmail = typeof row.ownerEmail === 'string' ? row.ownerEmail.trim().toLowerCase() : ''
    const voterEmail = voter.email.trim().toLowerCase()
    return Boolean(claimEmail && voterEmail && claimEmail === voterEmail)
}

/** MongoDB's duplicate-key code: the answer when two votes race for one launch identity. */
export function isDuplicateVoteError(err: unknown): boolean {
    return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000
}

const fenceReady = new WeakMap<object, true>()

/**
 * Unique fences make a second vote impossible, whatever the route does. The inbox index is partial
 * so pre-inbox-hash rows keep working. False refuses the vote rather than counting without a fence.
 */
export async function ensureVoteFence(db: { collection(name: string): unknown }): Promise<boolean> {
    if (fenceReady.get(db)) return true
    const votes = db.collection(LAUNCH_VOTES_COLLECTION) as {
        createIndex?(keys: Record<string, 1>, options: Record<string, unknown>): Promise<unknown>
    }
    try {
        await votes.createIndex?.({ slug: 1, voterHandle: 1 }, { unique: true, background: true })
        await votes.createIndex?.(
            { slug: 1, inboxHash: 1 },
            {
                unique: true,
                background: true,
                partialFilterExpression: { inboxHash: { $exists: true } },
                name: 'launch_votes_slug_inboxHash_unique',
            }
        )
    } catch {
        return false
    }
    fenceReady.set(db, true)
    return true
}
