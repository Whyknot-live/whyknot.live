import { createMiddleware } from 'hono/factory'
import { rateLimitCheck, connectRedis } from '../utils/redis'
import { getClientAddress } from '../utils/request'
import { securityLogger } from '../utils/logger'

type LocalRateLimitEntry = {
   count: number
   expiresAt: number
   limit: number
}

export type RateLimitRedisMode = 'auto' | 'flag' | 'disabled'

export const MAX_LOCAL_RATE_KEYS = 2000

const localRateLimitMapRefs = new Set<WeakRef<Map<string, LocalRateLimitEntry>>>()

export function resetLocalRateLimiter(): void {
   for (const ref of localRateLimitMapRefs) {
      const map = ref.deref()
      if (map) {
         map.clear()
      } else {
         localRateLimitMapRefs.delete(ref)
      }
   }
}

export function getLocalRateLimiterSize(): number {
   let total = 0
   for (const ref of localRateLimitMapRefs) {
      const map = ref.deref()
      if (map) {
         total += map.size
      } else {
         localRateLimitMapRefs.delete(ref)
      }
   }
   return total
}

export type RateLimitRedisDeps = {
   connectRedis?: (url?: string) => Promise<unknown>
   rateLimitCheck?: (
      key: string,
      maxRequests?: number,
      windowSeconds?: number
   ) => Promise<{ allowed: boolean; remaining: number; resetAt: number }>
}

export type RateLimitOptions = {
   maxRequests?: number
   windowSeconds?: number
   keyPrefix?: string
   redisMode?: RateLimitRedisMode
   redisKeyPrefix?: string
   maxLocalKeys?: number
   endpointName?: string
   buildErrorBody?: (resetAt: number) => Record<string, unknown>
   now?: () => number
   nowFn?: () => number
   redis?: RateLimitRedisDeps
   connectRedisFn?: typeof connectRedis
   rateLimitCheckFn?: typeof rateLimitCheck
}

function defaultBuildErrorBody(resetAt: number, nowFn: () => number = Date.now): Record<string, unknown> {
   return {
      error: 'rate_limited',
      message: 'Too many requests, please try again later',
      retryAfter: Math.ceil((resetAt - nowFn()) / 1000)
   }
}

export const securityHeaders = createMiddleware(async (c, next) => {
   await next()

   securityLogger.debug('Applying security headers', { path: c.req.path })

   // Security headers
   c.header('X-Frame-Options', 'DENY')
   c.header('X-Content-Type-Options', 'nosniff')
   c.header('Referrer-Policy', 'strict-origin-when-cross-origin')
   c.header('X-XSS-Protection', '1; mode=block')
   c.header('Permissions-Policy', 'geolocation=(), microphone=(), camera=()')

   // HSTS - only in production
   if (process.env.NODE_ENV === 'production') {
      c.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload')
   }

   // CSP - strict policy without unsafe-inline
   c.header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
   )
})

// Rate limiting middleware factory
export function rateLimitMiddleware(options: RateLimitOptions = {}) {
   const {
      maxRequests = 100,
      windowSeconds = 60,
      keyPrefix = 'global',
      redisMode = 'flag',
      redisKeyPrefix,
      maxLocalKeys = MAX_LOCAL_RATE_KEYS,
      endpointName,
      now,
      nowFn,
      redis,
      connectRedisFn,
      rateLimitCheckFn
   } = options
   const effectiveNow = now ?? nowFn ?? Date.now
   const buildErrorBody =
      options.buildErrorBody ?? ((resetAt: number) => defaultBuildErrorBody(resetAt, effectiveNow))
   const effectiveConnectRedis = redis?.connectRedis ?? connectRedisFn ?? connectRedis
   const effectiveRateLimitCheck = redis?.rateLimitCheck ?? rateLimitCheckFn ?? rateLimitCheck

   const maxKeys = Math.max(1, maxLocalKeys)
   const localRateLimitMap = new Map<string, LocalRateLimitEntry>()
   localRateLimitMapRefs.add(new WeakRef(localRateLimitMap))
   const effectiveRedisPrefix = redisKeyPrefix !== undefined ? redisKeyPrefix : keyPrefix

   function pruneLocalRateLimiter(now: number) {
      for (const [key, entry] of localRateLimitMap) {
         if (entry.expiresAt <= now) {
            localRateLimitMap.delete(key)
         }
      }
      if (localRateLimitMap.size <= maxKeys) {
         return
      }
      const snapshot = Array.from(localRateLimitMap.entries())
      snapshot.sort((a, b) => a[1].expiresAt - b[1].expiresAt)
      for (const [key] of snapshot) {
         localRateLimitMap.delete(key)
         if (localRateLimitMap.size <= maxKeys) {
            break
         }
      }
   }

   function applyLocalRateLimit(key: string) {
      const currentTime = effectiveNow()
      pruneLocalRateLimiter(currentTime)
      const entry = localRateLimitMap.get(key)
      const windowMs = windowSeconds * 1000
      if (!entry || entry.expiresAt <= currentTime) {
         const expiresAt = currentTime + windowMs
         localRateLimitMap.set(key, { count: 1, expiresAt, limit: maxRequests })
         if (localRateLimitMap.size > maxKeys) {
            pruneLocalRateLimiter(currentTime)
         }
         return { allowed: true, remaining: maxRequests - 1, resetAt: expiresAt }
      }
      entry.count += 1
      return {
         allowed: entry.count <= maxRequests,
         remaining: Math.max(0, maxRequests - entry.count),
         resetAt: entry.expiresAt
      }
   }

   return createMiddleware(async (c, next) => {
      // Skip rate limiting for health checks
      if (c.req.path === '/health' || c.req.path === '/') {
         return next()
      }

      const ip = getClientAddress(c)
      const localKey = keyPrefix ? `${keyPrefix}:${ip}` : ip
      const redisKey = effectiveRedisPrefix ? `${effectiveRedisPrefix}:${ip}` : ip
      let handledByRedis = false

      securityLogger.debug('Rate limit check', {
         ip,
         path: c.req.path,
         keyPrefix,
         ...(endpointName ? { endpoint: endpointName } : {})
      })

      const redisUrl = process.env.REDIS_URL
      const useRedis =
         redisMode === 'auto'
            ? Boolean(redisUrl)
            : redisMode === 'flag'
               ? process.env.USE_REDIS_RATE_LIMIT === '1' && Boolean(redisUrl)
               : false

      // Use Redis rate limiting if enabled and available
      if (useRedis && redisUrl) {
         try {
            await effectiveConnectRedis(redisUrl)
            const rateLimit = await effectiveRateLimitCheck(
               redisKey,
               maxRequests,
               windowSeconds
            )

            // Add rate limit headers
            c.header('X-RateLimit-Limit', String(maxRequests))
            c.header('X-RateLimit-Remaining', String(rateLimit.remaining))
            c.header('X-RateLimit-Reset', String(rateLimit.resetAt))

            handledByRedis = true

            if (!rateLimit.allowed) {
               securityLogger.warn('Rate limit exceeded (Redis)', {
                  ip,
                  path: c.req.path,
                  keyPrefix,
                  ...(endpointName ? { endpoint: endpointName } : {})
               })
               return c.json(buildErrorBody(rateLimit.resetAt), 429)
            }
         } catch (error) {
            // Log and fall through to bounded in-memory enforcement
            securityLogger.error('Rate limit check failed, falling back to in-memory', {
               ...(endpointName ? { endpoint: endpointName } : {}),
               error: error instanceof Error ? error.message : 'Unknown error'
            })
         }
      }

      if (!handledByRedis) {
         const fallback = applyLocalRateLimit(localKey)
         c.header('X-RateLimit-Limit', String(maxRequests))
         c.header('X-RateLimit-Remaining', String(fallback.remaining))
         c.header('X-RateLimit-Reset', String(fallback.resetAt))
         if (!fallback.allowed) {
            securityLogger.warn('Rate limit exceeded (in-memory)', {
               ip,
               path: c.req.path,
               keyPrefix,
               ...(endpointName ? { endpoint: endpointName } : {})
            })
            return c.json(buildErrorBody(fallback.resetAt), 429)
         }
      }

      return next()
   })
}
