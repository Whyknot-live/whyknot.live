export interface LocalRateLimiterOptions {
    windowMs: number
    maxRequests: number
    maxKeys: number
    maxPrunePerCheck?: number
}

export interface LocalRateLimitResult {
    allowed: boolean
    remaining: number
    resetAt: number
}

interface LocalRateEntry {
    count: number
    expiresAt: number
}

const DEFAULT_MAX_PRUNE_PER_CHECK = 32

/**
 * Fixed-window in-memory rate limiter with O(1) amortized head expiry and O(1)
 * capacity eviction. All entries in an instance share a uniform `windowMs`, so
 * Map insertion order matches ascending `expiresAt` when renewed keys are
 * deleted before re-insertion.
 */
export class LocalRateLimiter {
    private readonly entries = new Map<string, LocalRateEntry>()
    private readonly windowMs: number
    private readonly maxRequests: number
    private readonly maxKeys: number
    private readonly maxPrunePerCheck: number

    constructor(options: LocalRateLimiterOptions) {
        const {
            windowMs,
            maxRequests,
            maxKeys,
            maxPrunePerCheck = DEFAULT_MAX_PRUNE_PER_CHECK,
        } = options

        if (!Number.isFinite(windowMs) || windowMs <= 0) {
            throw new RangeError('windowMs must be a positive number')
        }
        if (!Number.isFinite(maxRequests) || maxRequests < 0) {
            throw new RangeError('maxRequests must be a non-negative number')
        }
        if (!Number.isFinite(maxKeys) || maxKeys < 1) {
            throw new RangeError('maxKeys must be at least 1')
        }
        if (!Number.isFinite(maxPrunePerCheck) || maxPrunePerCheck < 1) {
            throw new RangeError('maxPrunePerCheck must be at least 1')
        }

        this.windowMs = windowMs
        this.maxRequests = maxRequests
        this.maxKeys = Math.floor(maxKeys)
        this.maxPrunePerCheck = Math.floor(maxPrunePerCheck)
    }

    get size(): number {
        return this.entries.size
    }

    check(key: string, now: number = Date.now()): LocalRateLimitResult {
        this.pruneExpiredHead(now)

        const existing = this.entries.get(key)
        if (!existing || existing.expiresAt <= now) {
            if (existing) {
                // Delete before set so the renewed key moves to the tail of Map insertion order.
                this.entries.delete(key)
            }
            const resetAt = now + this.windowMs
            this.entries.set(key, { count: 1, expiresAt: resetAt })
            this.evictOldestIfOverCapacity()
            return {
                allowed: this.maxRequests >= 1,
                remaining: Math.max(0, this.maxRequests - 1),
                resetAt,
            }
        }

        existing.count += 1
        return {
            allowed: existing.count <= this.maxRequests,
            remaining: Math.max(0, this.maxRequests - existing.count),
            resetAt: existing.expiresAt,
        }
    }

    private pruneExpiredHead(now: number): void {
        let pruned = 0
        for (const [oldestKey, oldestEntry] of this.entries) {
            if (oldestEntry.expiresAt > now || pruned >= this.maxPrunePerCheck) {
                break
            }
            this.entries.delete(oldestKey)
            pruned += 1
        }
    }

    private evictOldestIfOverCapacity(): void {
        while (this.entries.size > this.maxKeys) {
            const oldestKey = this.entries.keys().next().value
            if (oldestKey === undefined) {
                break
            }
            this.entries.delete(oldestKey)
        }
    }
}
