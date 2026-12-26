import { bareSiteHost } from './editorial-sites'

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

/**
 * A listing, or a verified or approved claim, holds a handle. A pending or failed claim does not:
 * anyone can start one. Accounts are checked by the caller.
 */
export async function isHandleTaken(db: HandleStore, handle: string): Promise<boolean> {
    const match = makerHandleMatch(handle)
    if (await db.collection('submissions').findOne({ makerHandle: match })) return true
    return Boolean(await db.collection('claims').findOne({
        status: { $in: ['verified', 'approved'] },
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
        // Launch every fence before awaiting any: one refusal must not hide the
        // later account, vote and mail-cap guards from startup or health checks.
        await Promise.all([
            ...wanted.map(async ([name, field]) => {
                const collection = db.collection(name) as IndexStore
                await collection.createIndex?.({ [field]: 1 }, { unique: true, background: true })
            }),
            (async () => {
                // A mail slot names an email address, so it is deleted when its day is over.
                const slots = db.collection(MAKER_MAIL_SLOTS_COLLECTION) as IndexStore
                await slots.createIndex?.({ expiresAt: 1 }, { expireAfterSeconds: 0, background: true })
            })()
        ])
    } catch {
        return false
    }
    indexesReady.set(db, true)
    return true
}

export type ListingProof = { slug: string; makerHandle: string }

export interface HandleListStore extends HandleStore {
    collection(name: string): ReturnType<HandleStore['collection']> & {
        find(filter: Record<string, unknown>): {
            sort(order: Record<string, 1 | -1>): { toArray(): Promise<Record<string, unknown>[]> }
        }
    }
}

/**
 * Whether this email may open the account for a handle that has no account yet. Three ways only:
 * a handle nobody has used, the key of its first listing, or an editor's approval.
 *
 * listings                  | no approved claim                     | approved claim
 * none                      | anyone, unless a claim is verified    | its email only
 * keyless only              | nobody                                | its email only
 * first listing not refused | its key                               | its email only
 * first listing rejected    | nobody                                | its email only
 * on several websites       | the first key and one for each site   | its email only
 *
 * A verified claim opens nothing: anyone who owns any domain can get one. Approvals that carry
 * different emails open nothing. Keyless listings and later rejected ones do not count.
 */
export async function mayRegisterHandle(
    db: HandleListStore,
    input: { handle: string; email: string; proofs: ListingProof[] }
): Promise<boolean> {
    const match = makerHandleMatch(input.handle)
    const claims = db.collection('claims')
    const approved = await claims.find({ status: 'approved', makerHandle: match }).sort({ createdAt: 1 }).toArray()
    if (approved.length > 0) {
        const email = input.email.trim().toLowerCase()
        return approved.every((claim) => String(claim.ownerEmail ?? '').toLowerCase() === email)
    }
    const listings = await db.collection('submissions').find({ makerHandle: match }).sort({ createdAt: 1 }).toArray()
    if (listings.length === 0) return !(await claims.findOne({ status: 'verified', makerHandle: match }))

    const keyed = listings.filter((listing) => listing.handleUnproven === undefined)
    const first = keyed[0]
    if (!first || first.status === 'rejected') return false
    const key = makerHandleKey(input.handle)
    const held = (listing: Record<string, unknown>) =>
        input.proofs.some((proof) => proof.slug === listing.slug && makerHandleKey(proof.makerHandle) === key)
    if (!held(first)) return false
    const site = (listing: Record<string, unknown>) => bareSiteHost(listing.url) || String(listing.url ?? '')
    const counted = keyed.filter((listing) => listing.status !== 'rejected')
    return counted.every((listing) => counted.some((other) => site(other) === site(listing) && held(other)))
}

/** A listing made before the handle was last given by an editor has a key that does nothing. */
export async function isListingKeyVoid(
    db: HandleStore,
    listing: { makerHandle?: unknown; createdAt?: unknown }
): Promise<boolean> {
    const maker = (await db
        .collection(MAKERS_COLLECTION)
        .findOne({ normalizedHandle: makerHandleKey(String(listing.makerHandle ?? '')) })) as
        { keysVoidBefore?: Date } | null
    if (!maker?.keysVoidBefore) return false
    return new Date(listing.createdAt as Date).getTime() < new Date(maker.keysVoidBefore).getTime()
}

/**
 * The part of an update filter that keeps a previous owner's words: rows are keyed by handle, so
 * the account id must match. A row with no id is refused only if it was written before a move.
 */
export async function ownRowFilter(db: HandleStore, session: { makerId: string }): Promise<Record<string, unknown>> {
    const maker = (await db.collection(MAKERS_COLLECTION).findOne({ makerId: session.makerId })) as
        { previousOwners?: Array<{ replacedAt: Date }> } | null
    const movedAt = maker?.previousOwners?.at(-1)?.replacedAt
    return {
        $or: [
            { authorMakerId: session.makerId },
            { authorMakerId: { $exists: false }, ...(movedAt ? { createdAt: { $gte: movedAt } } : {}) },
        ],
    }
}
