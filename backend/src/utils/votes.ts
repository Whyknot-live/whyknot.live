/**
 * The vote record: one row per (launch, voter handle), and the one place the backend says what a
 * vote is worth.
 *
 * Jay's picks Q22 = A and Q23 = A (4 Dec 2026): "makers vote, a verified domain carries full
 * weight". The site publishes the same two numbers in `frontend/src/lib/ranking.ts`; the test at
 * `backend/src/tests/votes.test.ts` reads that file and fails if the two copies ever disagree, so
 * there is one published truth even though there are two files.
 *
 * Nothing here stores a token. A maker session rotates (a resubmit mints a new one), so a vote
 * keyed by the token would let the same person vote again after every rotation. The key is the
 * session's own maker handle, which is what makes two sessions for the same handle on the same
 * launch one vote - and what lets one maker vote on as many launches as the board lists.
 *
 * The weight is about the VOTER, not the launch: a vote is `verified` when the voter's handle
 * holds an approved domain claim, otherwise `unverified`. The launch's own domain says nothing
 * about the person backing someone else's launch.
 */

export const LAUNCH_VOTES_COLLECTION = 'launch_votes'

/** The claims store, read for the voter's own approved domain claim (`routes/claim.ts:229`). */
export const CLAIMS_COLLECTION = 'claims'

/**
 * What one vote is worth, by whether the VOTER holds an approved domain claim.
 *
 * THE OWNER MAY CHANGE THE NUMBER: these values are Jay's, not a constant of nature (his words,
 * 4 Dec: "verified full, unverified a quarter"). Change this object and
 * `frontend/src/lib/ranking.ts`'s `VOTE_WEIGHTS` in the same commit; the sync test reads that
 * file. Two keys only - a third tier would be a number he never gave.
 */
export const VOTE_WEIGHTS = {
    verified: 1,
    unverified: 0.25,
} as const

export type VoteSource = keyof typeof VOTE_WEIGHTS
export type VotesBySource = Partial<Record<VoteSource, number>>

/** Both sources, heaviest first. A list, not a third weight. */
export const VOTE_SOURCES: readonly VoteSource[] = ['verified', 'unverified']

export type LaunchVoteDocument = {
    slug: string
    voterHandle: string
    weight: number
    source: VoteSource
    createdAt: Date
}

export type VoteCounts = {
    votes: number
    bySource: VotesBySource
}

export function voteSourceFor(voterVerified: boolean): VoteSource {
    return voterVerified ? 'verified' : 'unverified'
}

export function voteWeightFor(source: VoteSource): number {
    return VOTE_WEIGHTS[source]
}

/**
 * The voter key: the session's maker handle, normalised. Not the token (tokens rotate) and not a
 * hash of it (a hash changes on every rotation too).
 *
 * Keyed together with the launch slug by the `launch_votes` unique index, so two sessions minted
 * for the same handle on the same launch are one vote - while the same handle stays free to vote
 * on every other launch. That is the point.
 */
export function voterKey(makerHandle: string): string | null {
    const handle = makerHandle.trim().toLowerCase()
    return handle.length > 0 ? handle : null
}

/** The slice of the claims store the weight needs. */
export interface ClaimsCollection {
    findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The authenticated voter identity whose approved claim can grant verified weight. */
export type AuthenticatedVoter = {
    voterHandle: string
    makerId: string
    email: string
}

/**
 * The read that answers "does this authenticated voter hold an approved claim?".
 *
 * An approved claim grants verified weight ONLY when it matches this voter's handle AND is bound
 * to this authenticated maker account — either via `makerId` (preferred) or, for legacy claims
 * created before `makerId` was recorded, via a matching verified `ownerEmail`.
 */
export function approvedClaimFilter(voter: AuthenticatedVoter): Record<string, unknown> {
    const normalizedEmail = voter.email.trim().toLowerCase()
    return {
        status: 'approved',
        makerHandle: { $regex: `^${escapeRegExp(voter.voterHandle)}$`, $options: 'i' },
        $or: [
            { makerId: voter.makerId },
            {
                makerId: { $exists: false },
                ownerEmail: { $regex: `^${escapeRegExp(normalizedEmail)}$`, $options: 'i' },
            },
        ],
    }
}

/**
 * Whether a fetched claim says the authenticated voter proved a domain.
 *
 * The filter already constrains handle and ownership binding, and this re-checks both in
 * application code so a driver or test fake can never confer verified weight from an unlinked
 * handle string or another maker's claim.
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

/**
 * Whether the authenticated voter proved a domain, and whether the store could be asked at all.
 *
 * A claims-store error must not block a vote, and must not invent trust either: it reads as
 * unverified, the honest quarter, and the caller logs it. `failed` exists so the route can say so
 * out loud instead of swallowing a broken store.
 */
export async function readVoterVerification(
    claims: ClaimsCollection,
    voter: AuthenticatedVoter
): Promise<{ verified: boolean; failed: boolean }> {
    try {
        const row = await claims.findOne(approvedClaimFilter(voter))
        return { verified: isApprovedClaim(row, voter), failed: false }
    } catch {
        return { verified: false, failed: true }
    }
}

/** One accepted vote as stored. Built pure so the clock is the caller's, never `new Date()` here. */
export function buildVoteDocument(input: {
    slug: string
    makerHandle: string
    voterVerified: boolean
    now: Date
}): LaunchVoteDocument | null {
    const slug = input.slug.trim()
    const voterHandle = voterKey(input.makerHandle)
    if (!slug || !voterHandle) return null
    const source = voteSourceFor(input.voterVerified)
    return {
        slug,
        voterHandle,
        weight: voteWeightFor(source),
        source,
        createdAt: input.now,
    }
}

function count(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0
}

/**
 * The launch's own counters, sanitised. A stored value we cannot read counts as zero, never NaN,
 * and an unknown source key is simply not copied out.
 */
export function readVoteCounts(launch: Record<string, unknown>): VoteCounts {
    const raw = launch.votesBySource
    const bySource: VotesBySource = {}
    if (raw && typeof raw === 'object') {
        for (const source of VOTE_SOURCES) {
            const value = (raw as Record<string, unknown>)[source]
            if (value !== undefined) bySource[source] = count(value)
        }
    }
    return { votes: count(launch.votes), bySource }
}

/** What the counters become after one accepted vote; used only when the fresh read fails. */
export function addVote(counts: VoteCounts, source: VoteSource): VoteCounts {
    return {
        votes: counts.votes + 1,
        bySource: { ...counts.bySource, [source]: (counts.bySource[source] ?? 0) + 1 },
    }
}

/** MongoDB's duplicate-key code: the fence's answer when two votes race for one (slug, handle). */
export function isDuplicateVoteError(err: unknown): boolean {
    return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 11000
}

/**
 * The fence: a second row for the same (launch, handle) is refused by the store, not by a prior
 * read, so two taps that race cannot both count.
 *
 * Its permanent home is the index list in `backend/src/utils/mongo.ts`. This unit may not edit
 * that file, so the route builds it lazily through `ensureVoteUniqueness`; the lead should move
 * it to the connect-time list and delete the lazy path.
 */
export const VOTE_UNIQUE_INDEX: Record<string, 1 | -1> = { slug: 1, voterHandle: 1 }

export interface VoteIndexCollection {
    createIndex?(keys: Record<string, 1 | -1>, options?: Record<string, unknown>): Promise<unknown>
}

/**
 * Make sure the unique fence exists before a vote is accepted.
 *
 * Returns false when the store refused the index, so the route can fail closed with a 503 rather
 * than accept votes the fence cannot guard. A test fake has no `createIndex` and its rows are
 * unique in memory, so it reports ready.
 */
export async function ensureVoteUniqueness(collection: VoteIndexCollection): Promise<boolean> {
    if (typeof collection.createIndex !== 'function') return true
    try {
        await collection.createIndex(VOTE_UNIQUE_INDEX, { unique: true, background: true })
        return true
    } catch {
        return false
    }
}
