/**
 * Submit-flow shared helpers (P1).
 *
 * Pure functions only — no DB, no network — so they stay unit-testable
 * with node:test and reusable across the scrape / submit / slots routes.
 * Slug style intentionally mirrors frontend/src/lib/content.ts.
 */

export const SLOT_CAPACITY = 3
export const TAGLINE_MAX_LENGTH = 60
export const SCRAPE_TIMEOUT_MS = 5000
export const MAX_SCRAPE_BYTES = 1024 * 1024 // 1MB cap (C2: own scrape code only)

export function slugify(value: string): string {
    return value
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
}

/**
 * Normalize a user-pasted URL for storage + dedupe.
 * Prepends https:// when no scheme is present, lowercases the host,
 * drops default ports and fragments. Throws Error('invalid_url') when
 * the input is not a usable http(s) URL.
 */
export function normalizeUrl(raw: string): string {
    const trimmed = raw.trim()
    if (!trimmed) {
        throw new Error('invalid_url')
    }
    const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`
    let parsed: URL
    try {
        parsed = new URL(withScheme)
    } catch {
        throw new Error('invalid_url')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('invalid_url')
    }
    if (!parsed.hostname || /\s/.test(parsed.hostname)) {
        throw new Error('invalid_url')
    }
    parsed.hostname = parsed.hostname.toLowerCase()
    if (
        (parsed.protocol === 'http:' && parsed.port === '80') ||
        (parsed.protocol === 'https:' && parsed.port === '443')
    ) {
        parsed.port = ''
    }
    parsed.hash = ''
    const out = parsed.toString()
    if (parsed.pathname === '/' && !parsed.search) {
        return out.slice(0, -1)
    }
    return out
}

/** Tagline rule from the submit spec: non-empty, max 60 chars. */
export function isTaglineValid(tagline: string): boolean {
    const trimmed = tagline.trim()
    return trimmed.length > 0 && trimmed.length <= TAGLINE_MAX_LENGTH
}

export function countWords(text: string): number {
    return text.trim().split(/\s+/).filter(Boolean).length
}

// --- SSRF guard (shared canonical IP parser + DNS pinning in ./ssrf) ---
import { isBlockedHostname, isPrivateIp, isPrivateIpv4, isPrivateIpv6 } from './ssrf'
export { isBlockedHostname, isPrivateIp, isPrivateIpv4, isPrivateIpv6 }

// --- Scrape parsing (title / meta description / stack hints) ---

function decodeHtmlEntities(value: string): string {
    return value
        .replace(/&amp;/gi, '&')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&nbsp;/gi, ' ')
}

function extractMetaAttribute(tag: string, attr: string): string {
    const doubleQuoted = new RegExp(`(?:^|\\s)${attr}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)
    if (doubleQuoted?.[1] !== undefined) {
        return doubleQuoted[1]
    }
    const singleQuoted = new RegExp(`(?:^|\\s)${attr}\\s*=\\s*'([^']*)'`, 'i').exec(tag)
    if (singleQuoted?.[1] !== undefined) {
        return singleQuoted[1]
    }
    return ''
}

function extractMetaByKeys(html: string, keys: string[], maxLength = 500): string {
    const tags = html.match(/<meta\b[^>]*>/gi) ?? []
    for (const key of keys) {
        const lowerKey = key.toLowerCase()
        for (const tag of tags) {
            const nameVal = extractMetaAttribute(tag, 'name').trim().toLowerCase()
            const propVal = extractMetaAttribute(tag, 'property').trim().toLowerCase()
            if (nameVal === lowerKey || propVal === lowerKey) {
                const rawContent = extractMetaAttribute(tag, 'content')
                const cleaned = decodeHtmlEntities(rawContent).replace(/\s+/g, ' ').trim()
                if (cleaned) {
                    return cleaned.slice(0, maxLength)
                }
            }
        }
    }
    return ''
}

export function extractTitle(html: string): string {
    const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
    if (!match?.[1]) {
        return ''
    }
    return decodeHtmlEntities(match[1]).replace(/\s+/g, ' ').trim().slice(0, 200)
}

export function extractMetaDescription(html: string): string {
    return extractMetaByKeys(html, ['description', 'og:description', 'twitter:description'], 500)
}

/** Trim a scraped description down to the 60-character tagline limit. */
export function buildSuggestedTagline(description: string): string {
    const cleaned = description.replace(/\s+/g, ' ').trim()
    if (!cleaned) {
        return ''
    }
    if (cleaned.length <= TAGLINE_MAX_LENGTH) {
        return cleaned
    }
    const slice = cleaned.slice(0, TAGLINE_MAX_LENGTH)
    const lastSpace = slice.lastIndexOf(' ')
    const trimmed = lastSpace >= Math.floor(TAGLINE_MAX_LENGTH * 0.5) ? slice.slice(0, lastSpace) : slice
    return trimmed.replace(/[\s,.;:!?-]+$/, '').trim()
}

const MAX_SUGGESTED_TOPICS = 5
const MAX_SUGGESTED_TOPIC_LENGTH = 32

function normalizeTopicTag(raw: string): string {
    const cleaned = raw
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
    if (!cleaned || cleaned.length > MAX_SUGGESTED_TOPIC_LENGTH) {
        return ''
    }
    return cleaned
}

/** Extract normalized tags from <meta name="keywords"> combined with stackHints (up to 5). */
export function extractSuggestedTopics(html: string, stackHints: string[] = []): string[] {
    const keywordsRaw = extractMetaByKeys(html, ['keywords'], 500)
    const keywordParts = keywordsRaw ? keywordsRaw.split(',') : []
    const combined = [...keywordParts, ...stackHints]
    const seen = new Set<string>()
    const topics: string[] = []
    for (const raw of combined) {
        const tag = normalizeTopicTag(raw)
        if (!tag || seen.has(tag)) {
            continue
        }
        seen.add(tag)
        topics.push(tag)
        if (topics.length >= MAX_SUGGESTED_TOPICS) {
            break
        }
    }
    return topics
}

/** Extract and validate a public http(s) Open Graph / Twitter image URL. */
export function extractOgImage(html: string, pageUrl: string): string | null {
    const raw = extractMetaByKeys(html, ['og:image', 'twitter:image'], 2048)
    if (!raw) {
        return null
    }
    let parsed: URL
    try {
        parsed = new URL(raw, pageUrl)
    } catch {
        return null
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null
    }
    if (!parsed.hostname || isBlockedHostname(parsed.hostname) || isPrivateIp(parsed.hostname)) {
        return null
    }
    return parsed.toString()
}

const STACK_HINT_PATTERNS: Array<{ hint: string; pattern: RegExp }> = [
    { hint: 'nextjs', pattern: /_next\/static|__next/i },
    { hint: 'nuxt', pattern: /_nuxt\/|__nuxt/i },
    { hint: 'gatsby', pattern: /gatsby/i },
    { hint: 'remix', pattern: /remix\./i },
    { hint: 'react', pattern: /data-reactroot|__react|react-dom/i },
    { hint: 'vue', pattern: /data-v-[a-f0-9]+|__vue__|vue\./i },
    { hint: 'svelte', pattern: /svelte/i },
    { hint: 'tailwind', pattern: /tailwind/i },
    { hint: 'wordpress', pattern: /wp-content|wp-includes|wordpress/i },
    { hint: 'webflow', pattern: /webflow/i },
    { hint: 'framer', pattern: /framer/i },
    { hint: 'shopify', pattern: /cdn\.shopify|myshopify\.com/i },
    { hint: 'ghost', pattern: /ghost\.(css|js)|"ghost":/i }
]

/** Linear-time Astro detector to avoid regex backtracking on repeated `<meta` tags. */
function hasAstroHint(html: string): boolean {
    if (/astro-island/i.test(html)) {
        return true
    }
    const lower = html.toLowerCase()
    let pos = 0
    while (pos < lower.length) {
        const start = lower.indexOf('<meta', pos)
        if (start === -1) {
            return false
        }
        const end = lower.indexOf('>', start + 5)
        if (end === -1) {
            return false
        }
        const tag = lower.slice(start + 5, end)
        if (tag.includes('generator') && tag.includes('astro')) {
            return true
        }
        pos = end + 1
    }
    return false
}

/** Best-effort stack hints from raw HTML (own code per C2). */
export function detectStackHints(html: string): string[] {
    const hints: string[] = []
    if (hasAstroHint(html)) {
        hints.push('astro')
    }
    for (const { hint, pattern } of STACK_HINT_PATTERNS) {
        if (pattern.test(html)) {
            hints.push(hint)
        }
    }
    return hints
}

// --- Launch slots ---

export interface SlotAvailability {
    date: string // YYYY-MM-DD (UTC)
    capacity: number
    taken: number
    available: number
}

export function toSlotDateString(date: Date): string {
    return date.toISOString().slice(0, 10)
}

/** Tomorrow (UTC) — the earliest day a fresh submission can launch. */
export function earliestSlotDate(from: Date = new Date()): string {
    return toSlotDateString(new Date(from.getTime() + 24 * 60 * 60 * 1000))
}

export function buildAvailability(
    counts: Record<string, number>,
    startDate: string,
    days: number
): SlotAvailability[] {
    const base = new Date(`${startDate}T00:00:00.000Z`)
    const slots: SlotAvailability[] = []
    for (let i = 0; i < days; i++) {
        const date = toSlotDateString(new Date(base.getTime() + i * 24 * 60 * 60 * 1000))
        const taken = counts[date] ?? 0
        slots.push({
            date,
            capacity: SLOT_CAPACITY,
            taken,
            available: Math.max(0, SLOT_CAPACITY - taken)
        })
    }
    return slots
}

/** First date with free capacity, scanning forward from startDate. */
export function findNextFreeSlot(
    counts: Record<string, number>,
    startDate: string,
    maxDays = 90
): string | null {
    for (const slot of buildAvailability(counts, startDate, maxDays)) {
        if (slot.available > 0) {
            return slot.date
        }
    }
    return null
}
