import { createMiddleware } from 'hono/factory'
import {
   checkRateLimit,
   routesUseRedis,
   setRateLimitHeaders,
   type RateLimit
} from '../utils/rate-limit'
import { getClientAddress } from '../utils/request'
import { securityLogger } from '../utils/logger'

export {
   MAX_LOCAL_RATE_KEYS,
   applyLocalRateLimit,
   getLocalRateLimiterSize,
   resetLocalRateLimiter
} from '../utils/rate-limit'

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

export type RateLimitRedisDeps = {
   connectRedis?: (url?: string) => Promise<unknown>
   rateLimitCheck?: (
      key: string,
      maxRequests?: number,
      windowSeconds?: number
   ) => Promise<RateLimit>
}

export type RateLimitOptions = {
   maxRequests?: number
   windowSeconds?: number
   keyPrefix?: string
   now?: () => number
   redis?: RateLimitRedisDeps
}

// Rate limiting middleware factory
export function rateLimitMiddleware(options: RateLimitOptions = {}) {
   const {
      maxRequests = 100,
      windowSeconds = 60,
      keyPrefix = 'global',
      now = Date.now,
      redis
   } = options
   const injectedConnectRedis = redis?.connectRedis
   const injectedRateLimitCheck = redis?.rateLimitCheck

   return createMiddleware(async (c, next) => {
      // Skip rate limiting for health checks
      if (c.req.path === '/health' || c.req.path === '/') {
         return next()
      }

      const ip = getClientAddress(c)
      const rateLimitKey = `${keyPrefix}:${ip}`

      securityLogger.debug('Rate limit check', { ip, path: c.req.path, keyPrefix })

      let rateLimit: RateLimit
      try {
         if (injectedRateLimitCheck) {
            // Preserve the existing test seam. Production never connects in the request path.
            const redisUrl = process.env.REDIS_URL
            if (routesUseRedis(process.env) && redisUrl) {
               await injectedConnectRedis?.(redisUrl)
               rateLimit = await injectedRateLimitCheck(rateLimitKey, maxRequests, windowSeconds)
            } else {
               rateLimit = await checkRateLimit(rateLimitKey, maxRequests, windowSeconds, false, now)
            }
         } else {
            // The global limit uses the shared background connection whenever one is configured.
            rateLimit = await checkRateLimit(rateLimitKey, maxRequests, windowSeconds, true, now)
         }
      } catch (error) {
         securityLogger.error('Rate limit check failed', {
            error: error instanceof Error ? error.message : 'Unknown error'
         })
         rateLimit = await checkRateLimit(rateLimitKey, maxRequests, windowSeconds, false, now)
      }

      setRateLimitHeaders(c, maxRequests, rateLimit)
      if (!rateLimit.allowed) {
         securityLogger.warn('Rate limit exceeded', { ip, path: c.req.path, keyPrefix })
         return c.json({
            error: 'rate_limited',
            message: 'Too many requests, please try again later',
            retryAfter: Math.ceil((rateLimit.resetAt - now()) / 1000)
         }, 429)
      }

      return next()
   })
}
