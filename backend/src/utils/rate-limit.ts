import type { Context } from 'hono'
import { validateEnv } from './env'
import { apiLogger } from './logger'
import { connectRedis, rateLimitCheck } from './redis'
import { getClientAddress } from './request'

type LocalRateEntry = {
    count: number
    expiresAt: number
}

export interface RateLimitEnv {
    USE_REDIS_RATE_LIMIT?: string
    REDIS_URL?: string
}

export interface RateLimitCheckResult {
    allowed: boolean
    remaining: number
    resetAt: number
}

export interface RateLimitLogger {
    warn: (message: string, context?: Record<string, unknown>) => void
    error: (message: string, context?: Record<string, unknown>) => void
}

export interface FixedWindowRateLimiterOptions {
    windowMs: number
    maxRequests: number
    maxTrackedKeys?: number
    useRedis?: boolean
    keyPrefix?: string
    endpoint: string
    buildLimitResponse?: (c: Context) => Response
    now?: () => number
    getEnv?: () => RateLimitEnv
    connectRedisFn?: (url?: string) => Promise<unknown>
    rateLimitCheckFn?: (
        key: string,
        maxRequests: number,
        windowSeconds: number
    ) => Promise<RateLimitCheckResult>
    logger?: RateLimitLogger
}

export interface RateLimitEnforceOptions {
    ip?: string
    env?: RateLimitEnv
    endpoint?: string
}

export interface FixedWindowRateLimiter {
    enforce: (c: Context, options?: RateLimitEnforceOptions) => Promise<Response | null>
    reset: () => void
    readonly size: number
}

const DEFAULT_MAX_TRACKED_KEYS = 1000

function defaultBuildLimitResponse(c: Context): Response {
    return c.json({ error: 'rate_limited' }, 429)
}

function setRateLimitHeaders(
    c: Context,
    maxRequests: number,
    result: RateLimitCheckResult
): void {
    c.header('X-RateLimit-Limit', String(maxRequests))
    c.header('X-RateLimit-Remaining', String(result.remaining))
    c.header('X-RateLimit-Reset', String(result.resetAt))
}

export function createFixedWindowRateLimiter(
    options: FixedWindowRateLimiterOptions
): FixedWindowRateLimiter {
    const {
        windowMs,
        maxRequests,
        maxTrackedKeys = DEFAULT_MAX_TRACKED_KEYS,
        useRedis = false,
        keyPrefix = '',
        endpoint: defaultEndpoint,
        buildLimitResponse = defaultBuildLimitResponse,
        now: getNow = Date.now,
        getEnv = validateEnv,
        connectRedisFn = connectRedis,
        rateLimitCheckFn = rateLimitCheck,
        logger = apiLogger
    } = options

    const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000))
    const recent = new Map<string, LocalRateEntry>()

    function prune(now: number): void {
        for (const [key, entry] of recent) {
            if (entry.expiresAt <= now) {
                recent.delete(key)
            }
        }
        if (recent.size <= maxTrackedKeys) {
            return
        }
        const entries = Array.from(recent.entries())
        entries.sort((a, b) => a[1].expiresAt - b[1].expiresAt)
        for (const [key] of entries) {
            recent.delete(key)
            if (recent.size <= maxTrackedKeys) {
                break
            }
        }
    }

    function applyLocal(key: string, now: number): RateLimitCheckResult {
        prune(now)
        const entry = recent.get(key)
        if (!entry || entry.expiresAt <= now) {
            const resetAt = now + windowMs
            recent.set(key, { count: 1, expiresAt: resetAt })
            if (recent.size > maxTrackedKeys) {
                prune(now)
            }
            return {
                allowed: true,
                remaining: Math.max(0, maxRequests - 1),
                resetAt
            }
        }
        entry.count += 1
        return {
            allowed: entry.count <= maxRequests,
            remaining: Math.max(0, maxRequests - entry.count),
            resetAt: entry.expiresAt
        }
    }

    async function enforce(
        c: Context,
        callOptions?: RateLimitEnforceOptions
    ): Promise<Response | null> {
        const ip = callOptions?.ip ?? getClientAddress(c)
        const endpoint = callOptions?.endpoint ?? defaultEndpoint
        const key = keyPrefix ? `${keyPrefix}${ip}` : ip

        if (useRedis) {
            const env = callOptions?.env ?? getEnv()
            const redisUrl = env.USE_REDIS_RATE_LIMIT === '1' ? env.REDIS_URL : undefined
            if (redisUrl) {
                try {
                    await connectRedisFn(redisUrl)
                    const rateLimit = await rateLimitCheckFn(key, maxRequests, windowSeconds)
                    setRateLimitHeaders(c, maxRequests, rateLimit)
                    if (!rateLimit.allowed) {
                        logger.warn('Rate limit exceeded', { ip, endpoint })
                        return buildLimitResponse(c)
                    }
                    return null
                } catch (redisError) {
                    logger.error('Redis rate limit error, falling back to in-memory', {
                        error: redisError instanceof Error ? redisError.message : 'Unknown error',
                        endpoint
                    })
                }
            }
        }

        const localResult = applyLocal(key, getNow())
        setRateLimitHeaders(c, maxRequests, localResult)
        if (!localResult.allowed) {
            logger.warn('Rate limit exceeded (in-memory)', { ip, endpoint })
            return buildLimitResponse(c)
        }
        return null
    }

    return {
        enforce,
        reset: () => {
            recent.clear()
        },
        get size(): number {
            return recent.size
        }
    }
}
