import { Hono } from 'hono'
import { z } from 'zod'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { apiLogger } from '../utils/logger'
import { buildAvailability, earliestSlotDate, toSlotDateString } from '../utils/submit'

const MAX_DAYS = 60

const querySchema = z.object({
    days: z.coerce.number().int().min(1).max(MAX_DAYS).default(14)
})

export interface SlotsCollection {
    aggregate<T = Record<string, unknown>>(pipeline: Record<string, unknown>[]): {
        toArray(): Promise<T[]>
    }
}

export interface SlotsDb {
    collection(name: string): SlotsCollection
}

export interface SlotsDeps {
    db?: () => Promise<SlotsDb>
    now?: () => Date
}

async function defaultDb(): Promise<SlotsDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as SlotsDb
}

export function createSlotsRouter(deps: SlotsDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const now = deps.now ?? (() => new Date())

    router.get('/slots/availability', async (c) => {
        const parsed = querySchema.safeParse({ days: c.req.query('days') ?? undefined })
        if (!parsed.success) {
            return c.json({ error: 'invalid_request' }, 400)
        }

        try {
            const db = await resolveDb()
            const current = now()
            const start = earliestSlotDate(current)
            const startMs = new Date(`${start}T00:00:00.000Z`).getTime()
            const end = toSlotDateString(new Date(startMs + parsed.data.days * 24 * 60 * 60 * 1000))
            const rows = await db
                .collection('submissions')
                .aggregate<{ _id: string; count: number }>([
                    { $match: { slotDate: { $gte: start, $lt: end } } },
                    { $group: { _id: '$slotDate', count: { $sum: 1 } } }
                ])
                .toArray()
            const counts: Record<string, number> = {}
            for (const row of rows) {
                counts[row._id] = row.count
            }
            // Capacity is the in-memory SLOT_CAPACITY constant; only the
            // per-day counts are read from the submissions collection.
            return c.json(buildAvailability(counts, start, parsed.data.days))
        } catch (err) {
            apiLogger.error('Slots availability failed', {
                error: err instanceof Error ? err.message : 'Unknown error'
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    return router
}

export default createSlotsRouter()
