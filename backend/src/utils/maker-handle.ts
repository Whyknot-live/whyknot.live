// Handles are compared without case, surrounding space or a leading @, so "Jay", "jay" and "@jay"
// are one person everywhere ownership is decided.
export function makerHandleKey(handle: string): string {
    return handle.trim().toLowerCase().replace(/^@+/, '').trim()
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function makerHandleMatch(handle: string): { $regex: string; $options: string } {
    return { $regex: `^\\s*@*\\s*${escapeRegExp(makerHandleKey(handle))}\\s*$`, $options: 'i' }
}

export const MAKERS_COLLECTION = 'makers'

export interface HandleStore {
    collection(name: string): {
        findOne(
            filter: Record<string, unknown>,
            options?: { sort: Record<string, 1 | -1> }
        ): Promise<unknown>
    }
}

/** Accepted by sign-in, claims and submit alike, so every new handle can do all three. */
export const MAKER_HANDLE_RE = /^[A-Za-z0-9_-]{1,64}$/

export const MAKER_CHALLENGES_COLLECTION = 'maker_login_challenges'
export const MAKER_MAIL_SLOTS_COLLECTION = 'maker_mail_slots'

/** A listing or a claim that is not rejected holds a handle. Accounts are checked by the caller. */
export async function isHandleTaken(db: HandleStore, handle: string): Promise<boolean> {
    const match = makerHandleMatch(handle)
    if (await db.collection('submissions').findOne({ makerHandle: match })) return true
    return Boolean(await db.collection('claims').findOne({
        status: { $in: ['pending', 'verified', 'failed', 'approved'] },
        makerHandle: match,
    }))
}

export async function hasMakerAccount(db: HandleStore, handle: string): Promise<boolean> {
    return Boolean(await db.collection(MAKERS_COLLECTION).findOne({ normalizedHandle: makerHandleKey(handle) }))
}

/** A sign-in is current while its account exists and has not been signed out everywhere. */
export async function isSessionCurrent(
    db: HandleStore,
    session: { makerId: string; version?: number }
): Promise<boolean> {
    const maker = (await db.collection(MAKERS_COLLECTION).findOne({ makerId: session.makerId })) as
        { sessionVersion?: unknown } | null
    return maker !== null && Number(maker.sessionVersion ?? 0) === (session.version ?? 0)
}

const indexesReady = new WeakMap<object, true>()

type IndexStore = { createIndex?(keys: Record<string, 1>, options: Record<string, unknown>): Promise<unknown> }

/**
 * One account per handle and per email, and one mail slot per key, rest on unique indexes.
 * False means they could not be built: the caller refuses rather than run without them.
 */
export async function ensureMakerIndexes(db: { collection(name: string): unknown }): Promise<boolean> {
    if (indexesReady.get(db)) return true
    const wanted: Array<[string, string]> = [
        [MAKERS_COLLECTION, 'normalizedHandle'],
        [MAKERS_COLLECTION, 'email'],
        [MAKERS_COLLECTION, 'makerId'],
        [MAKER_CHALLENGES_COLLECTION, 'tokenHash'],
        [MAKER_MAIL_SLOTS_COLLECTION, 'key'],
    ]
    try {
        for (const [name, field] of wanted) {
            const collection = db.collection(name) as IndexStore
            await collection.createIndex?.({ [field]: 1 }, { unique: true, background: true })
        }
        // A mail slot names an email address, so it is deleted when its day is over.
        const slots = db.collection(MAKER_MAIL_SLOTS_COLLECTION) as IndexStore
        await slots.createIndex?.({ expiresAt: 1 }, { expireAfterSeconds: 0, background: true })
    } catch {
        return false
    }
    indexesReady.set(db, true)
    return true
}

export type ListingProof = { slug: string; makerHandle: string }

/**
 * Whether this email may open the account for a handle that has no account yet.
 *
 * listings        | no claim in force | verified claim  | approved claim
 * none            | anyone            | claimant only   | claimant only
 * keyless only    | nobody (admin)    | claimant only   | claimant only
 * a keyed listing | key holder        | key holder      | claimant only
 *
 * Pending, failed and rejected claims are not in force: anyone can start one. A verified claim
 * never beats a listing key, or anyone could lock a maker out. The key is the one of the first
 * approved keyed listing, else the first keyed listing.
 */
export async function mayRegisterHandle(
    db: HandleStore,
    input: { handle: string; email: string; proofs: ListingProof[] }
): Promise<boolean> {
    const match = makerHandleMatch(input.handle)
    const claims = db.collection('claims')
    const ownerEmail = { $regex: `^${escapeRegExp(input.email.trim())}$`, $options: 'i' }
    if (await claims.findOne({ status: 'approved', makerHandle: match, ownerEmail })) return true
    if (await claims.findOne({ status: 'approved', makerHandle: match })) return false
    const submissions = db.collection('submissions')
    const proven = { makerHandle: match, handleUnproven: { $exists: false } }
    const oldestFirst: { sort: Record<string, 1 | -1> } = { sort: { createdAt: 1 } }
    const first = ((await submissions.findOne({ ...proven, status: 'approved' }, oldestFirst)) ??
        (await submissions.findOne(proven, oldestFirst))) as { slug?: unknown } | null
    if (first) {
        const key = makerHandleKey(input.handle)
        return input.proofs.some((proof) => proof.slug === first.slug && makerHandleKey(proof.makerHandle) === key)
    }

    if (await claims.findOne({ status: 'verified', makerHandle: match, ownerEmail })) return true
    // Only keyless listings are left: somebody else held the handle when they were sent.
    if (await submissions.findOne({ makerHandle: match })) return false
    return !(await claims.findOne({ status: 'verified', makerHandle: match }))
}
