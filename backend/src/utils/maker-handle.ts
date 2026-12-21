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

/** A handle is taken once a maker account, any listing or an approved claim holds it. */
export async function isHandleTaken(db: HandleStore, handle: string): Promise<boolean> {
    const match = makerHandleMatch(handle)
    if (await db.collection(MAKERS_COLLECTION).findOne({ normalizedHandle: makerHandleKey(handle) })) return true
    if (await db.collection('submissions').findOne({ makerHandle: match })) return true
    return Boolean(await db.collection('claims').findOne({ status: 'approved', makerHandle: match }))
}

export type ListingProof = { slug: string; makerHandle: string }

/**
 * Whether this email may open the account for a handle that has no account yet.
 * - An approved claim decides it: only that claim's email.
 * - Otherwise a handle with listings needs the key of its first approved listing (or its first
 *   listing when none is approved yet).
 * - A handle nobody has used is free.
 */
export async function mayRegisterHandle(
    db: HandleStore,
    input: { handle: string; email: string; proofs: ListingProof[] }
): Promise<boolean> {
    const match = makerHandleMatch(input.handle)
    const claims = db.collection('claims')
    const ownClaim = await claims.findOne({
        status: 'approved',
        makerHandle: match,
        ownerEmail: { $regex: `^${escapeRegExp(input.email.trim())}$`, $options: 'i' },
    })
    if (ownClaim) return true
    if (await claims.findOne({ status: 'approved', makerHandle: match })) return false

    const submissions = db.collection('submissions')
    const oldestFirst: { sort: Record<string, 1 | -1> } = { sort: { createdAt: 1 } }
    const first = ((await submissions.findOne({ makerHandle: match, status: 'approved' }, oldestFirst)) ??
        (await submissions.findOne({ makerHandle: match }, oldestFirst))) as { slug?: unknown } | null
    if (!first) return true
    const key = makerHandleKey(input.handle)
    return input.proofs.some((proof) => proof.slug === first.slug && makerHandleKey(proof.makerHandle) === key)
}
