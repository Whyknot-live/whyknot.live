/**
 * The vote record: one row per (launch, voter handle). Every vote counts the same.
 *
 * Nothing here stores a token. A sign-in rotates, so a vote keyed by the token would let the same
 * person vote again after every rotation. The key is the account's own handle.
 *
 * A vote an editor removes as fake keeps its row, marked with when and why. The row still holds
 * the person's one place on that launch, so a removed vote cannot be cast again.
 */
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

/** MongoDB's duplicate-key code: the answer when two votes race for one (launch, handle). */
export function isDuplicateVoteError(err: unknown): boolean {
    return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === 11000
}

const fenceReady = new WeakMap<object, true>()

/**
 * The unique index that makes a second vote impossible, whatever the route does. False means it
 * could not be built, and the caller refuses the vote rather than count without it.
 */
export async function ensureVoteFence(db: { collection(name: string): unknown }): Promise<boolean> {
    if (fenceReady.get(db)) return true
    const votes = db.collection(LAUNCH_VOTES_COLLECTION) as {
        createIndex?(keys: Record<string, 1>, options: Record<string, unknown>): Promise<unknown>
    }
    try {
        await votes.createIndex?.({ slug: 1, voterHandle: 1 }, { unique: true, background: true })
    } catch {
        return false
    }
    fenceReady.set(db, true)
    return true
}
