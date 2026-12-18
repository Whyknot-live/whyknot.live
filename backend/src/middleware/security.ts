import { createMiddleware } from 'hono/factory';
import { rateLimitCheck, connectRedis } from '../utils/redis';
import { getClientAddress } from '../utils/request';
import { securityLogger } from '../utils/logger';

type LocalRateLimitEntry = {
    count: number;
    expiresAt: number;
    limit: number;
};

const localRateLimitMap = new Map<string, LocalRateLimitEntry>();
export const MAX_LOCAL_RATE_KEYS = 2000;

export function resetLocalRateLimiter(): void {
    localRateLimitMap.clear();
}

export function getLocalRateLimiterSize(): number {
    return localRateLimitMap.size;
}

function pruneLocalRateLimiter(now: number) {
    for (const [key, entry] of localRateLimitMap) {
        if (entry.expiresAt <= now) {
            localRateLimitMap.delete(key);
        }
    }
    if (localRateLimitMap.size <= MAX_LOCAL_RATE_KEYS) {
        return;
    }
    const snapshot = Array.from(localRateLimitMap.entries());
    snapshot.sort((a, b) => a[1].expiresAt - b[1].expiresAt);
    for (const [key] of snapshot) {
        localRateLimitMap.delete(key);
        if (localRateLimitMap.size <= MAX_LOCAL_RATE_KEYS) {
            break;
        }
    }
}

function applyLocalRateLimit(key: string, maxRequests: number, windowSeconds: number, nowFn: () => number = Date.now) {
    const now = nowFn();
    pruneLocalRateLimiter(now);
    const entry = localRateLimitMap.get(key);
    const windowMs = windowSeconds * 1000;
    if (!entry || entry.expiresAt <= now) {
        const expiresAt = now + windowMs;
        localRateLimitMap.set(key, { count: 1, expiresAt, limit: maxRequests });
        return { allowed: true, remaining: maxRequests - 1, resetAt: expiresAt };
    }
    entry.count += 1;
    return {
        allowed: entry.count <= maxRequests,
        remaining: Math.max(0, maxRequests - entry.count),
        resetAt: entry.expiresAt,
    };
}

export const securityHeaders = createMiddleware(async (c, next) => {
    await next();

    securityLogger.debug('Applying security headers', { path: c.req.path });

    // Security headers
    c.header('X-Frame-Options', 'DENY');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('X-XSS-Protection', '1; mode=block');
    c.header('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');

    // HSTS - only in production
    if (process.env.NODE_ENV === 'production') {
        c.header('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
    }

    // CSP - strict policy without unsafe-inline
    c.header(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
});

export type RateLimitRedisDeps = {
    connectRedis?: (url?: string) => Promise<unknown>;
    rateLimitCheck?: (
        key: string,
        maxRequests?: number,
        windowSeconds?: number,
    ) => Promise<{ allowed: boolean; remaining: number; resetAt: number }>;
};

export type RateLimitOptions = {
    maxRequests?: number;
    windowSeconds?: number;
    keyPrefix?: string;
    now?: () => number;
    redis?: RateLimitRedisDeps;
};

// Rate limiting middleware factory
export function rateLimitMiddleware(options: RateLimitOptions = {}) {
    const { maxRequests = 100, windowSeconds = 60, keyPrefix = 'global', now = Date.now, redis } = options;
    const connectRedisFn = redis?.connectRedis ?? connectRedis;
    const rateLimitCheckFn = redis?.rateLimitCheck ?? rateLimitCheck;

    return createMiddleware(async (c, next) => {
        // Skip rate limiting for health checks
        if (c.req.path === '/health' || c.req.path === '/') {
            return next();
        }

        const ip = getClientAddress(c);
        const rateLimitKey = `${keyPrefix}:${ip}`;
        let handledByRedis = false;

        securityLogger.debug('Rate limit check', { ip, path: c.req.path, keyPrefix });

        // Use Redis rate limiting only when explicitly opted in and configured
        const redisUrl = process.env.REDIS_URL;
        if (process.env.USE_REDIS_RATE_LIMIT === '1' && Boolean(redisUrl)) {
            try {
                await connectRedisFn(redisUrl);
                const rateLimit = await rateLimitCheckFn(rateLimitKey, maxRequests, windowSeconds);

                // Add rate limit headers
                c.header('X-RateLimit-Limit', String(maxRequests));
                c.header('X-RateLimit-Remaining', String(rateLimit.remaining));
                c.header('X-RateLimit-Reset', String(rateLimit.resetAt));

                handledByRedis = true;

                if (!rateLimit.allowed) {
                    securityLogger.warn('Rate limit exceeded (Redis)', { ip, path: c.req.path, keyPrefix });
                    return c.json(
                        {
                            error: 'rate_limited',
                            message: 'Too many requests, please try again later',
                            retryAfter: Math.ceil((rateLimit.resetAt - now()) / 1000),
                        },
                        429,
                    );
                }
            } catch (error) {
                // Log but don't block on Redis errors
                securityLogger.error('Rate limit check failed', {
                    error: error instanceof Error ? error.message : 'Unknown error',
                });
            }
        }

        if (!handledByRedis) {
            const fallback = applyLocalRateLimit(rateLimitKey, maxRequests, windowSeconds, now);
            c.header('X-RateLimit-Limit', String(maxRequests));
            c.header('X-RateLimit-Remaining', String(fallback.remaining));
            c.header('X-RateLimit-Reset', String(fallback.resetAt));
            if (!fallback.allowed) {
                securityLogger.warn('Rate limit exceeded (in-memory)', { ip, path: c.req.path, keyPrefix });
                return c.json(
                    {
                        error: 'rate_limited',
                        message: 'Too many requests, please try again later',
                        retryAfter: Math.ceil((fallback.resetAt - now()) / 1000),
                    },
                    429,
                );
            }
        }

        return next();
    });
}
