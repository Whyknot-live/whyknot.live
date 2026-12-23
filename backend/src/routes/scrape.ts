import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import { getClientAddress } from '../utils/request'
import { apiLogger } from '../utils/logger'
import { SsrfError, safeFetch } from '../utils/ssrf'
import {
    normalizeUrl,
    detectStackHints,
    extractTitle,
    extractMetaDescription,
    buildSuggestedTagline,
    extractSuggestedTopics,
    extractOgImage,
    SCRAPE_TIMEOUT_MS,
    MAX_SCRAPE_BYTES
} from '../utils/submit'

const router = new Hono()

const schema = z.object({
    url: z.string().trim().min(1).max(2048)
})

// Local in-memory rate limit state (mirrors waitlist.ts fallback)
type LocalRateEntry = { count: number; expiresAt: number }
const recent = new Map<string, LocalRateEntry>()
const WINDOW = 60 * 1000 // 1 minute
const MAX_PER_WINDOW = 10
const MAX_TRACKED_IPS = 1000

router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

function pruneRecent(now: number) {
    for (const [ip, entry] of recent) {
        if (entry.expiresAt <= now) {
            recent.delete(ip)
        }
    }
    if (recent.size <= MAX_TRACKED_IPS) {
        return
    }
    const entries = Array.from(recent.entries())
    entries.sort((a, b) => a[1].expiresAt - b[1].expiresAt)
    for (const [ip] of entries) {
        recent.delete(ip)
        if (recent.size <= MAX_TRACKED_IPS) {
            break
        }
    }
}

function applyLocalRateLimit(ip: string, now: number) {
    pruneRecent(now)
    const entry = recent.get(ip)
    if (!entry || entry.expiresAt <= now) {
        recent.set(ip, { count: 1, expiresAt: now + WINDOW })
        return { allowed: true, remaining: MAX_PER_WINDOW - 1, resetAt: now + WINDOW }
    }
    entry.count += 1
    return {
        allowed: entry.count <= MAX_PER_WINDOW,
        remaining: Math.max(0, MAX_PER_WINDOW - entry.count),
        resetAt: entry.expiresAt
    }
}

router.post('/scrape-preview', async (c) => {
    const body = await c.req.json().catch(() => null)
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
        return c.json({ error: 'invalid_request' }, 400)
    }

    const ip = getClientAddress(c)
    const now = Date.now()
    const localResult = applyLocalRateLimit(ip, now)
    c.header('X-RateLimit-Limit', String(MAX_PER_WINDOW))
    c.header('X-RateLimit-Remaining', String(localResult.remaining))
    c.header('X-RateLimit-Reset', String(localResult.resetAt))
    if (!localResult.allowed) {
        apiLogger.warn('Rate limit exceeded (in-memory)', { ip, endpoint: 'scrape-preview' })
        return c.json({ error: 'rate_limited' }, 429)
    }

    let normalized: string
    try {
        normalized = normalizeUrl(parsed.data.url)
    } catch {
        return c.json({ error: 'invalid_url' }, 400)
    }

    const hostname = new URL(normalized).hostname

    try {
        const res = await safeFetch(normalized, {
            timeoutMs: SCRAPE_TIMEOUT_MS,
            maxBytes: MAX_SCRAPE_BYTES,
            followRedirects: true,
            headers: {
                'User-Agent': 'WhyKnotBot/1.0 (+https://whyknot.live)',
                Accept: 'text/html,application/xhtml+xml'
            }
        })
        if (!res.ok) {
            return c.json({ error: 'unreachable' }, 400)
        }
        const contentType = res.headers.get('content-type') ?? ''
        if (!contentType.includes('text/html')) {
            return c.json({ error: 'not_html' }, 400)
        }
        const html = res.body
        const title = extractTitle(html)
        const description = extractMetaDescription(html)
        const stackHints = detectStackHints(html)
        const suggestedTagline = buildSuggestedTagline(description)
        const suggestedTopics = extractSuggestedTopics(html, stackHints)
        const ogImage = extractOgImage(html, res.finalUrl || normalized)
        return c.json({
            title,
            description,
            stackHints,
            suggestedTagline,
            suggestedTopics,
            ogImage,
            screenshotStatus: 'placeholder'
        })
    } catch (err) {
        if (err instanceof SsrfError) {
            if (err.code === 'blocked_host') {
                apiLogger.debug('Scrape blocked target', { hostname })
                return c.json({ error: 'blocked_host' }, 400)
            }
            if (err.code === 'invalid_url') {
                return c.json({ error: 'invalid_url' }, 400)
            }
            apiLogger.debug('Scrape target unreachable', { hostname, reason: err.code })
            return c.json({ error: 'unreachable' }, 400)
        }
        apiLogger.error('scrape-preview failed', {
            error: err instanceof Error ? err.message : 'Unknown error'
        })
        return c.json({ error: 'server_error' }, 500)
    }
})

export default router
