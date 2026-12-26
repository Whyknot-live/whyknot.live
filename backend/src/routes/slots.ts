import { Hono } from 'hono'
import { z } from 'zod'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { apiLogger } from '../utils/logger'
import { toSlotDateString, type SlotAvailability } from '../utils/submit'
import { nextMondays } from '../utils/vote-rules'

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
            const today = toSlotDateString(current)
            const end = toSlotDateString(new Date(current.getTime() + parsed.data.days * 24 * 60 * 60 * 1000))
            const mondays = nextMondays(current, Math.ceil(parsed.data.days / 7) + 1)
                .map(toSlotDateString)
                .filter((date) => date < end)
                // A 60-day picker always offers exactly the eight Mondays submit accepts.
                .slice(0, 8)
            const rows = await db
                .collection('submissions')
                .aggregate<{ _id: string; count: number }>([
                    { $match: { slotDate: { $gte: today, $lt: end } } },
                    { $group: { _id: '$slotDate', count: { $sum: 1 } } }
                ])
                .toArray()
            const counts: Record<string, number> = {}
            for (const row of rows) {
                counts[row._id] = row.count
            }
            // Zero capacity means uncapped to the picker. available=1 keeps older clients from
            // treating a shared Monday as full; taken remains an informational count.
            const availability: SlotAvailability[] = mondays.map((date) => ({
                date,
                capacity: 0,
                taken: counts[date] ?? 0,
                available: 1,
            }))
            return c.json(availability)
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
