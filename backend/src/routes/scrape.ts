import { Hono } from 'hono'
import { z } from 'zod'
import { bodyLimit } from 'hono/body-limit'
import { checkRateLimit, routesUseRedis, setRateLimitHeaders } from '../utils/rate-limit'
import { getClientAddress } from '../utils/request'
import { apiLogger } from '../utils/logger'
import { SsrfError, safeFetch } from '../utils/ssrf'
import {
    normalizeUrl,
    detectStackHints,
    extractTitle,
    extractMetaDescription,
    SCRAPE_TIMEOUT_MS,
    MAX_SCRAPE_BYTES
} from '../utils/submit'

const router = new Hono()

const schema = z.object({
    url: z.string().trim().min(1).max(2048)
})

const MAX_PER_WINDOW = 10

router.use('*', bodyLimit({ maxSize: 16 * 1024 }))

router.post('/scrape-preview', async (c) => {
    const body = await c.req.json().catch(() => null)
    const parsed = schema.safeParse(body)
    if (!parsed.success) {
        return c.json({ error: 'invalid_request' }, 400)
    }

    const ip = getClientAddress(c)
    const rateLimit = await checkRateLimit(ip, MAX_PER_WINDOW, 60, routesUseRedis(process.env))
    setRateLimitHeaders(c, MAX_PER_WINDOW, rateLimit)
    if (!rateLimit.allowed) {
        apiLogger.warn('Rate limit exceeded', { ip, endpoint: 'scrape-preview' })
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
        return c.json({
            title: extractTitle(html),
            description: extractMetaDescription(html),
            stackHints: detectStackHints(html),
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
