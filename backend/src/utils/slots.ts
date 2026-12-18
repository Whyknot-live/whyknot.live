/**
 * Approved launch-slot capacity queries.
 *
 * Only submissions with `status: 'approved'` consume launch-day capacity.
 * Both `routes/submit.ts`, `routes/slots.ts`, and `routes/admin.ts` share
 * this helper so every capacity check uses the same `{ status: 1, slotDate: 1 }`
 * index (utils/mongo.ts) and never counts queued, changes_requested, or
 * rejected rows.
 */

export interface SlotCountCollection {
    aggregate<T extends Record<string, unknown>>(pipeline: Record<string, unknown>[]): {
        toArray(): Promise<T[]>
    }
}

export interface SlotCountDb {
    collection(name: 'submissions'): SlotCountCollection
}

export async function approvedSlotCounts(
    db: SlotCountDb,
    fromDate: string,
    toDate?: string
): Promise<Record<string, number>> {
    const slotDateFilter: Record<string, string> = { $gte: fromDate }
    if (toDate !== undefined) {
        slotDateFilter.$lt = toDate
    }

    const rows = await db
        .collection('submissions')
        .aggregate<{ _id: string; count: number }>([
            { $match: { status: 'approved', slotDate: slotDateFilter } },
            { $group: { _id: '$slotDate', count: { $sum: 1 } } }
        ])
        .toArray()

    const counts: Record<string, number> = {}
    for (const row of rows) {
        const slotDate = row['_id']
        if (typeof slotDate === 'string' && slotDate.length > 0) {
            counts[slotDate] = row.count
        }
    }
    return counts
}
