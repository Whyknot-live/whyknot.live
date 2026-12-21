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

export interface HandleStore {
    collection(name: string): {
        findOne(filter: Record<string, unknown>): Promise<unknown>
    }
}

/** A handle is taken once any listing carries it or an approved claim holds it. */
export async function isHandleTaken(db: HandleStore, handle: string): Promise<boolean> {
    const match = makerHandleMatch(handle)
    if (await db.collection('submissions').findOne({ makerHandle: match })) return true
    return Boolean(await db.collection('claims').findOne({ status: 'approved', makerHandle: match }))
}
