import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { sendWelcomeEmailIfEnabled } from '../utils/email'
import { rateLimitMiddleware } from '../middleware/security'
import { getClientAddress } from '../utils/request'
import { apiLogger } from '../utils/logger'

const MAX_INTERESTS = 10
const MAX_INTEREST_LENGTH = 48
const MAX_TYPE_LENGTH = 32
const EMAIL_MAX_LENGTH = 254

const schema = z.object({
    email: z.string().email().max(EMAIL_MAX_LENGTH),
    interests: z
        .array(z.string().trim().min(1).max(MAX_INTEREST_LENGTH))
        .max(MAX_INTERESTS)
        .optional(),
    timestamp: z.string().trim().max(64).optional(),
    type: z.string().trim().max(MAX_TYPE_LENGTH).optional()
})

export interface WaitlistCollection {
    insertOne(document: Record<string, unknown>): Promise<{ insertedId: { toString(): string } }>
    countDocuments(): Promise<number>
}

export interface WaitlistDb {
    collection(name: string): WaitlistCollection
}

export interface WaitlistRateLimitResult {
    allowed: boolean
    remaining: number
    resetAt: number
}

export interface WaitlistDeps {
    db?: () => Promise<WaitlistDb>
    redisRateLimit?: (
        redisUrl: string,
        ip: string,
        maxRequests: number,
        windowSeconds: number
    ) => Promise<WaitlistRateLimitResult>
    sendWelcomeEmail?: (email: string, position?: number) => void
    now?: () => number
}

async function defaultDb(): Promise<WaitlistDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as WaitlistDb
}

export function createWaitlistRouter(deps: WaitlistDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const sendWelcome = deps.sendWelcomeEmail ?? sendWelcomeEmailIfEnabled
    const now = deps.now ?? Date.now

    router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

    const waitlistRateLimit = rateLimitMiddleware({
        maxRequests: 10,
        windowSeconds: 60,
        keyPrefix: 'waitlist',
        redisMode: 'flag',
        redisKeyPrefix: '',
        maxLocalKeys: 1000,
        endpointName: 'waitlist',
        now,
        buildErrorBody: () => ({ error: 'rate_limited' }),
        ...(deps.redisRateLimit
            ? {
                  redis: {
                      connectRedis: async () => undefined,
                      rateLimitCheck: (key, maxRequests = 10, windowSeconds = 60) =>
                          deps.redisRateLimit!(process.env.REDIS_URL as string, key, maxRequests, windowSeconds)
                  }
              }
            : {})
    })

    router.post('/waitlist', waitlistRateLimit, async (c) => {
        const body = await c.req.json()
        const parsed = schema.safeParse(body)
        if (!parsed.success) {
            apiLogger.debug('Invalid waitlist submission', { errors: parsed.error.format() })
            return c.json({ error: 'invalid_email' }, 400)
        }

        const ip = getClientAddress(c)
        apiLogger.debug('Processing waitlist submission', { email: parsed.data.email, ip })

        try {
            const db = await resolveDb()

            // Prepare document with all data
            const interests = parsed.data.interests ?? []
            let submittedAt: Date | undefined
            if (parsed.data.timestamp) {
                const candidate = new Date(parsed.data.timestamp)
                if (Number.isNaN(candidate.valueOf())) {
                    return c.json({ error: 'invalid_timestamp' }, 400)
                }
                submittedAt = candidate
            }
            const document = {
                email: parsed.data.email,
                interests,
                type: parsed.data.type || 'waitlist',
                createdAt: new Date(now()),
                ...(submittedAt ? { submittedAt } : {})
            }

            const res = await db.collection('waitlist').insertOne(document)

            // Get waitlist position for the email
            const position = await db.collection('waitlist').countDocuments()

            apiLogger.info('Waitlist entry created', {
                email: parsed.data.email,
                position,
                id: res.insertedId.toString()
            })

            // Send optional email with position (fire-and-forget)
            void sendWelcome(parsed.data.email, position)

            return c.json({ ok: true, id: res.insertedId, position })
        } catch (err: unknown) {
            if (err && typeof err === 'object' && 'code' in err && err.code === 11000) {
                apiLogger.debug('Duplicate email attempt', { email: parsed.data.email })
                return c.json({ error: 'already_exists' }, 409)
            }

            // Environment-aware error logging to prevent information disclosure
            apiLogger.error('Waitlist submission error', {
                error: err instanceof Error ? err.message : 'Unknown error',
                code: err && typeof err === 'object' && 'code' in err ? err.code : undefined
            })

            return c.json({ error: 'server_error' }, 500)
        }
    })

    return router
}

export default createWaitlistRouter()
