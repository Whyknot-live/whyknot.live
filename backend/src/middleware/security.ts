import { createMiddleware } from 'hono/factory'
import { rateLimitCheck, connectRedis } from '../utils/redis'
import { getClientAddress } from '../utils/request'
import { securityLogger } from '../utils/logger'
import { LocalRateLimiter } from '../utils/local-rate-limiter'

const MAX_LOCAL_RATE_KEYS = 2000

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
export function rateLimitMiddleware(options: {
   maxRequests?: number
   windowSeconds?: number
   keyPrefix?: string
} = {}) {
   const {
      maxRequests = 100,
      windowSeconds = 60,
      keyPrefix = 'global'
   } = options

   const localLimiter = new LocalRateLimiter({
      windowMs: windowSeconds * 1000,
      maxRequests,
      maxKeys: MAX_LOCAL_RATE_KEYS
   })

   return createMiddleware(async (c, next) => {
      // Skip rate limiting for health checks
      if (c.req.path === '/health' || c.req.path === '/') {
         return next()
      }

      const ip = getClientAddress(c)
      const rateLimitKey = `${keyPrefix}:${ip}`
      let handledByRedis = false

      securityLogger.debug('Rate limit check', { ip, path: c.req.path, keyPrefix })

      // Use Redis rate limiting if available
      if (process.env.REDIS_URL) {
         try {
            await connectRedis(process.env.REDIS_URL)
            const rateLimit = await rateLimitCheck(
               rateLimitKey,
               maxRequests,
               windowSeconds
            )

            // Add rate limit headers
            c.header('X-RateLimit-Limit', String(maxRequests))
            c.header('X-RateLimit-Remaining', String(rateLimit.remaining))
            c.header('X-RateLimit-Reset', String(rateLimit.resetAt))

            handledByRedis = true

            if (!rateLimit.allowed) {
               securityLogger.warn('Rate limit exceeded (Redis)', { ip, path: c.req.path, keyPrefix })
               return c.json({
                  error: 'rate_limited',
                  message: 'Too many requests, please try again later',
                  retryAfter: Math.ceil((rateLimit.resetAt - Date.now()) / 1000)
               }, 429)
            }
         } catch (error) {
            // Log but don't block on Redis errors
            securityLogger.error('Rate limit check failed', {
               error: error instanceof Error ? error.message : 'Unknown error'
            })
         }
      }

      if (!handledByRedis) {
         const fallback = localLimiter.check(rateLimitKey)
         c.header('X-RateLimit-Limit', String(maxRequests))
         c.header('X-RateLimit-Remaining', String(fallback.remaining))
         c.header('X-RateLimit-Reset', String(fallback.resetAt))
         if (!fallback.allowed) {
            securityLogger.warn('Rate limit exceeded (in-memory)', { ip, path: c.req.path, keyPrefix })
            return c.json({
               error: 'rate_limited',
               message: 'Too many requests, please try again later',
               retryAfter: Math.ceil((fallback.resetAt - Date.now()) / 1000)
            }, 429)
         }
      }

      return next()
   })
}
