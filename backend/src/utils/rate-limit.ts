import type { Context } from 'hono'
import { countInRedis } from './redis'

/**
 * The one rate limiter. Counts in Redis when asked to and Redis answers, in memory otherwise,
 * so a limit holds whatever state Redis is in.
 */
export type RateLimit = { allowed: boolean; remaining: number; resetAt: number }

type LocalRateLimitEntry = { count: number; resetAt: number }

export const MAX_LOCAL_RATE_KEYS = 5000
const SWEEP_INTERVAL_MS = 10_000
const counts = new Map<string, LocalRateLimitEntry>()
let nextSweepAt = 0

export function resetLocalRateLimiter(): void {
  counts.clear()
  nextSweepAt = 0
}

export function getLocalRateLimiterSize(): number {
  return counts.size
}

function pruneLocalRateLimiter(now: number): void {
  if (now < nextSweepAt && counts.size <= MAX_LOCAL_RATE_KEYS) return
  nextSweepAt = now + SWEEP_INTERVAL_MS

  for (const [key, entry] of counts) {
    if (entry.resetAt <= now) counts.delete(key)
  }
  if (counts.size <= MAX_LOCAL_RATE_KEYS) return

  const snapshot = Array.from(counts.entries())
  snapshot.sort((a, b) => a[1].resetAt - b[1].resetAt)
  for (const [key] of snapshot) {
    counts.delete(key)
    if (counts.size <= MAX_LOCAL_RATE_KEYS) break
  }
}

export function applyLocalRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number,
  nowFn: () => number = Date.now
): RateLimit {
  const now = nowFn()
  pruneLocalRateLimiter(now)
  const entry = counts.get(key)

  if (!entry || entry.resetAt <= now) {
    const resetAt = now + windowSeconds * 1000
    counts.set(key, { count: 1, resetAt })
    return { allowed: true, remaining: maxRequests - 1, resetAt }
  }

  entry.count += 1
  return {
    allowed: entry.count <= maxRequests,
    remaining: Math.max(0, maxRequests - entry.count),
    resetAt: entry.resetAt
  }
}

export async function checkRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number,
  useRedis: boolean,
  nowFn: () => number = Date.now
): Promise<RateLimit> {
  const counted = useRedis ? await countInRedis(key, windowSeconds, nowFn) : null
  if (!counted) return applyLocalRateLimit(key, maxRequests, windowSeconds, nowFn)

  return {
    allowed: counted.count <= maxRequests,
    remaining: Math.max(0, maxRequests - counted.count),
    resetAt: counted.resetAt
  }
}

/** The routes with a limit of their own count in Redis only when this is switched on. */
export function routesUseRedis(env: { USE_REDIS_RATE_LIMIT?: string }): boolean {
  return env.USE_REDIS_RATE_LIMIT === '1'
}

export function setRateLimitHeaders(c: Pick<Context, 'header'>, maxRequests: number, limit: RateLimit): void {
  c.header('X-RateLimit-Limit', String(maxRequests))
  c.header('X-RateLimit-Remaining', String(limit.remaining))
  c.header('X-RateLimit-Reset', String(limit.resetAt))
}
