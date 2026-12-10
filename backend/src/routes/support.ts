import { randomBytes } from 'node:crypto'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { connectRedis, rateLimitCheck } from '../utils/redis'
import { getClientAddress } from '../utils/request'
import { apiLogger } from '../utils/logger'
import {
    sendSupportTicketEmailIfEnabled,
    type SupportTicketEmailPayload
} from '../utils/email'

export const SUPPORT_TOPICS = [
    'payment',
    'sponsor',
    'edit-recovery',
    'feedback',
    'general'
] as const

export type SupportTopic = (typeof SUPPORT_TOPICS)[number]

const MAX_NAME_LENGTH = 120
const MAX_EMAIL_LENGTH = 254
const MAX_SUBJECT_LENGTH = 200
const MAX_MESSAGE_LENGTH = 5000
const MAX_CONTEXT_VALUE_LENGTH = 120

const optionalContextField = z
    .string()
    .trim()
    .max(MAX_CONTEXT_VALUE_LENGTH)
    .optional()

const contextObjectSchema = z
    .object({
        slug: optionalContextField,
        reason: optionalContextField,
        tier: optionalContextField
    })
    .optional()

export const supportTicketSchema = z.object({
    name: z.string().trim().min(1).max(MAX_NAME_LENGTH),
    email: z.string().trim().email().max(MAX_EMAIL_LENGTH),
    topic: z.enum(SUPPORT_TOPICS).default('general'),
    subject: z.string().trim().min(1).max(MAX_SUBJECT_LENGTH),
    message: z.string().trim().min(1).max(MAX_MESSAGE_LENGTH),
    slug: optionalContextField,
    reason: optionalContextField,
    tier: optionalContextField,
    context: contextObjectSchema
})

export type SupportContext = {
    slug?: string
    reason?: string
    tier?: string
}

export interface SupportTicketDocument {
    ticketId: string
    name: string
    email: string
    topic: SupportTopic
    subject: string
    message: string
    context?: SupportContext
    status: 'open'
    createdAt: Date
    updatedAt: Date
}

export function normalizeSupportContext(input: {
    slug?: string
    reason?: string
    tier?: string
    context?: SupportContext
}): SupportContext | undefined {
    const slug = (input.slug || input.context?.slug || '').trim()
    const reason = (input.reason || input.context?.reason || '').trim()
    const tier = (input.tier || input.context?.tier || '').trim()
    const out: SupportContext = {}
    if (slug) out.slug = slug
    if (reason) out.reason = reason
    if (tier) out.tier = tier
    return Object.keys(out).length > 0 ? out : undefined
}

export function generateTicketId(now: Date = new Date()): string {
    const y = now.getUTCFullYear()
    const m = String(now.getUTCMonth() + 1).padStart(2, '0')
    const d = String(now.getUTCDate()).padStart(2, '0')
    const suffix = randomBytes(3).toString('hex').toUpperCase()
    return `WK-${y}${m}${d}-${suffix}`
}

type LocalRateEntry = { count: number; expiresAt: number }
const WINDOW_MS = 60 * 1000 // 1 minute
const MAX_PER_WINDOW = 5
const MAX_TRACKED_IPS = 1000

export interface SupportRouterDeps {
    insertTicket?: (doc: SupportTicketDocument) => Promise<void>
    notifyEmail?: (payload: SupportTicketEmailPayload) => void
    checkRateLimit?: (
        ip: string
    ) => Promise<{ allowed: boolean; remaining: number; resetAt: number }>
}

function createLocalRateLimiter(maxPerWindow = MAX_PER_WINDOW) {
    const recent = new Map<string, LocalRateEntry>()

    function prune(now: number) {
        for (const [ip, entry] of recent) {
            if (entry.expiresAt <= now) {
                recent.delete(ip)
            }
        }
        if (recent.size <= MAX_TRACKED_IPS) return
        const entries = Array.from(recent.entries())
        entries.sort((a, b) => a[1].expiresAt - b[1].expiresAt)
        for (const [ip] of entries) {
            recent.delete(ip)
            if (recent.size <= MAX_TRACKED_IPS) break
        }
    }

    return (ip: string) => {
        const now = Date.now()
        prune(now)
        const entry = recent.get(ip)
        if (!entry || entry.expiresAt <= now) {
            recent.set(ip, { count: 1, expiresAt: now + WINDOW_MS })
            return { allowed: true, remaining: maxPerWindow - 1, resetAt: now + WINDOW_MS }
        }
        entry.count += 1
        return {
            allowed: entry.count <= maxPerWindow,
            remaining: Math.max(0, maxPerWindow - entry.count),
            resetAt: entry.expiresAt
        }
    }
}

export function createSupportRouter(deps: SupportRouterDeps = {}) {
    const router = new Hono()
    const applyLocalRateLimit = createLocalRateLimiter()

    router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

    router.post('/support', async (c) => {
        const body = await c.req.json().catch(() => null)
        const parsed = supportTicketSchema.safeParse(body)
        if (!parsed.success) {
            apiLogger.debug('Invalid support ticket payload', { errors: parsed.error.format() })
            return c.json({ error: 'invalid_request' }, 400)
        }

        const ip = getClientAddress(c)
        let rateLimitResult: { allowed: boolean; remaining: number; resetAt: number }

        if (deps.checkRateLimit) {
            rateLimitResult = await deps.checkRateLimit(ip)
        } else {
            const env = validateEnv()
            const useRedis = env.USE_REDIS_RATE_LIMIT === '1' && Boolean(env.REDIS_URL)
            if (useRedis && env.REDIS_URL) {
                try {
                    await connectRedis(env.REDIS_URL)
                    rateLimitResult = await rateLimitCheck(`support:${ip}`, MAX_PER_WINDOW, 60)
                } catch (redisError) {
                    apiLogger.error('Redis rate limit error on support, falling back to in-memory', {
                        error: redisError instanceof Error ? redisError.message : 'Unknown error'
                    })
                    rateLimitResult = applyLocalRateLimit(ip)
                }
            } else {
                rateLimitResult = applyLocalRateLimit(ip)
            }
        }

        c.header('X-RateLimit-Limit', String(MAX_PER_WINDOW))
        c.header('X-RateLimit-Remaining', String(rateLimitResult.remaining))
        c.header('X-RateLimit-Reset', String(rateLimitResult.resetAt))

        if (!rateLimitResult.allowed) {
            apiLogger.warn('Rate limit exceeded', { ip, endpoint: 'support' })
            return c.json({ error: 'rate_limited' }, 429)
        }

        const now = new Date()
        const ticketId = generateTicketId(now)
        const context = normalizeSupportContext(parsed.data)
        const doc: SupportTicketDocument = {
            ticketId,
            name: parsed.data.name,
            email: parsed.data.email,
            topic: parsed.data.topic,
            subject: parsed.data.subject,
            message: parsed.data.message,
            ...(context ? { context } : {}),
            status: 'open',
            createdAt: now,
            updatedAt: now
        }

        try {
            if (deps.insertTicket) {
                await deps.insertTicket(doc)
            } else {
                const env = validateEnv()
                await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
                const db = getDb()
                await db.collection('support_tickets').insertOne(doc)
            }

            apiLogger.info('Support ticket created', {
                ticketId,
                topic: doc.topic,
                hasContext: Boolean(context)
            })

            const notify = deps.notifyEmail ?? sendSupportTicketEmailIfEnabled
            notify({
                ticketId: doc.ticketId,
                name: doc.name,
                email: doc.email,
                topic: doc.topic,
                subject: doc.subject,
                message: doc.message,
                context: doc.context
            })

            return c.json(
                {
                    ok: true,
                    ticketId: doc.ticketId,
                    topic: doc.topic,
                    createdAt: doc.createdAt.toISOString()
                },
                201
            )
        } catch (err) {
            apiLogger.error('Support ticket creation failed', {
                error: err instanceof Error ? err.message : 'Unknown error'
            })
            return c.json({ error: 'server_error' }, 500)
        }
    })

    return router
}

export default createSupportRouter()
