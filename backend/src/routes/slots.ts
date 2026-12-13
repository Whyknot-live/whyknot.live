import { Hono } from 'hono'
import { z } from 'zod'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { apiLogger } from '../utils/logger'
import { buildAvailability, toSlotDateString } from '../utils/submit'
import { approvedSlotCounts, type SlotCountDb } from '../utils/slots'

const MAX_DAYS = 60

const querySchema = z.object({
    days: z.coerce.number().int().min(1).max(MAX_DAYS).default(14)
})

export interface SlotsDeps {
    db?: () => Promise<SlotCountDb>
}

export function createSlotsRouter(deps: SlotsDeps = {}) {
    const router = new Hono()

    router.get('/slots/availability', async (c) => {
        const parsed = querySchema.safeParse({ days: c.req.query('days') ?? undefined })
        if (!parsed.success) {
            return c.json({ error: 'invalid_request' }, 400)
        }

        const db = deps.db
            ? await deps.db()
            : await (async () => {
                  const env = validateEnv()
                  await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
                  return getDb()
              })()

        try {
            const today = toSlotDateString(new Date())
            const end = toSlotDateString(new Date(Date.now() + parsed.data.days * 24 * 60 * 60 * 1000))
            const counts = await approvedSlotCounts(db, today, end)
            // Capacity is the in-memory SLOT_CAPACITY constant; only the
            // per-day approved counts are read from the submissions collection.
            return c.json(buildAvailability(counts, today, parsed.data.days))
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
