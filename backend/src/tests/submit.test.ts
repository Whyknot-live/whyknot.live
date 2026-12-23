import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    slugify,
    normalizeUrl,
    isTaglineValid,
    TAGLINE_MAX_LENGTH,
    SLOT_CAPACITY,
    toSlotDateString,
    earliestSlotDate,
    buildAvailability,
    findNextFreeSlot,
    isValidSlotDate,
    resolveRequestedSlot,
    detectStackHints,
    isBlockedHostname,
    isPrivateIp,
    countWords,
    extractTitle,
    extractMetaDescription
} from '../utils/submit'

describe('slugify', () => {
    it('lowercases and hyphenates', () => {
        assert.strictEqual(slugify('Hello World!'), 'hello-world')
    })

    it('trims and collapses separators', () => {
        assert.strictEqual(slugify('  Astro   Rocks__Yeah '), 'astro-rocks-yeah')
    })

    it('matches the frontend content helper for a maker name', () => {
        assert.strictEqual(slugify('Acme 2.0 (Beta)'), 'acme-2-0-beta')
    })
})

describe('normalizeUrl', () => {
    it('prepends https when no scheme is present', () => {
        assert.strictEqual(normalizeUrl('example.com'), 'https://example.com')
    })

    it('lowercases the host and keeps the path', () => {
        assert.strictEqual(normalizeUrl('https://Example.COM/foo/'), 'https://example.com/foo/')
    })

    it('strips the trailing slash on bare origins', () => {
        assert.strictEqual(normalizeUrl('http://example.com/'), 'http://example.com')
    })

    it('strips fragments and default ports', () => {
        assert.strictEqual(normalizeUrl('https://example.com:443/a#section'), 'https://example.com/a')
    })

    it('rejects non-http schemes', () => {
        assert.throws(() => normalizeUrl('ftp://example.com'), /invalid_url/)
    })

    it('rejects blank and unparsable input', () => {
        assert.throws(() => normalizeUrl('   '), /invalid_url/)
        assert.throws(() => normalizeUrl('not a url'), /invalid_url/)
    })
})

describe('tagline length', () => {
    it('accepts exactly 60 chars', () => {
        assert.strictEqual(TAGLINE_MAX_LENGTH, 60)
        assert.strictEqual(isTaglineValid('a'.repeat(60)), true)
    })

    it('rejects 61 chars and empty input', () => {
        assert.strictEqual(isTaglineValid('a'.repeat(61)), false)
        assert.strictEqual(isTaglineValid('   '), false)
    })
})

describe('slot dates', () => {
    it('formats slot dates as YYYY-MM-DD', () => {
        assert.strictEqual(toSlotDateString(new Date('2026-09-10T12:00:00.000Z')), '2026-09-10')
    })

    it('builds availability with capacity 3', () => {
        assert.strictEqual(SLOT_CAPACITY, 3)
        const slots = buildAvailability({ '2026-09-10': 3 }, '2026-09-10', 2)
        assert.deepStrictEqual(slots[0], { date: '2026-09-10', capacity: 3, taken: 3, available: 0 })
        assert.deepStrictEqual(slots[1], { date: '2026-09-11', capacity: 3, taken: 0, available: 3 })
    })

    it('finds the next free day, skipping full ones', () => {
        const counts = { '2026-09-10': 3, '2026-09-11': 1 }
        assert.strictEqual(findNextFreeSlot(counts, '2026-09-10'), '2026-09-11')
    })

    it('returns null when the whole window is full', () => {
        const counts = { '2026-09-10': 3, '2026-09-11': 9 }
        assert.strictEqual(findNextFreeSlot(counts, '2026-09-10', 2), null)
    })

    it('validates real calendar dates within the open slot window', () => {
        assert.strictEqual(isValidSlotDate('2026-09-11', '2026-09-11', 14), true)
        assert.strictEqual(isValidSlotDate('2026-09-24', '2026-09-11', 14), true)
        assert.strictEqual(isValidSlotDate('2026-09-10', '2026-09-11', 14), false) // before minDate
        assert.strictEqual(isValidSlotDate('2026-09-25', '2026-09-11', 14), false) // at end boundary
        assert.strictEqual(isValidSlotDate('2026-02-30', '2026-02-01', 90), false) // impossible date
        assert.strictEqual(isValidSlotDate('not-a-date', '2026-09-11', 14), false)
    })

    it('honors a chosen available slotDate', () => {
        const counts = { '2026-09-11': 1, '2026-09-14': 2 }
        assert.deepStrictEqual(
            resolveRequestedSlot('2026-09-14', counts, '2026-09-11', 90),
            { ok: true, slotDate: '2026-09-14' }
        )
    })

    it('returns 409 slot_full when the chosen slotDate is at capacity', () => {
        const counts = { '2026-09-11': 0, '2026-09-14': 3 }
        assert.deepStrictEqual(
            resolveRequestedSlot('2026-09-14', counts, '2026-09-11', 90),
            { ok: false, status: 409, error: 'slot_full' }
        )
    })

    it('returns 400 invalid_slot_date for dates before earliestSlotDate or invalid dates', () => {
        assert.deepStrictEqual(
            resolveRequestedSlot('2026-09-10', {}, '2026-09-11', 90),
            { ok: false, status: 400, error: 'invalid_slot_date' }
        )
        assert.deepStrictEqual(
            resolveRequestedSlot('2026-02-31', {}, '2026-02-01', 90),
            { ok: false, status: 400, error: 'invalid_slot_date' }
        )
    })

    it('falls back to the next free slot when slotDate is omitted', () => {
        const counts = { '2026-09-11': 3, '2026-09-12': 0 }
        assert.deepStrictEqual(
            resolveRequestedSlot(undefined, counts, '2026-09-11', 90),
            { ok: true, slotDate: '2026-09-12' }
        )
    })

    it('earliestSlotDate returns tomorrow UTC', () => {
        assert.strictEqual(earliestSlotDate(new Date('2026-12-10T18:00:00.000Z')), '2026-12-11')
    })
})

describe('scrape helpers', () => {
    it('detects stack hints from raw html', () => {
        const html = '<html><head><title>T</title></head><body><script src="/_next/static/x.js"></script></body></html>'
        assert.ok(detectStackHints(html).includes('nextjs'))
    })

    it('detects Astro from generator meta tag and astro-island element', () => {
        assert.deepStrictEqual(
            detectStackHints('<html><head><meta name="generator" content="Astro v4.0"></head></html>'),
            ['astro']
        )
        assert.deepStrictEqual(
            detectStackHints('<html><head><META NAME="GENERATOR" CONTENT="Astro v5.0"></head></html>'),
            ['astro']
        )
        assert.deepStrictEqual(
            detectStackHints('<html><body><astro-island uid="abc"></astro-island></body></html>'),
            ['astro']
        )
    })

    it('does not falsely detect Astro when generator and astro appear in separate tags', () => {
        const html =
            '<html><head><meta name="generator" content="Hugo"><meta name="description" content="astro"></head></html>'
        assert.strictEqual(detectStackHints(html).includes('astro'), false)
    })

    it('scans repeated unclosed meta generator tokens in linear time', () => {
        const malicious = '<meta generator'.repeat(1500)
        const start = performance.now()
        const hints = detectStackHints(malicious)
        const elapsedMs = performance.now() - start
        assert.deepStrictEqual(hints, [])
        assert.ok(elapsedMs < 50, `Expected < 50ms, got ${elapsedMs.toFixed(2)}ms`)
    })

    it('extracts title and meta description', () => {
        const html =
            '<html><head><title>  My Tool </title><meta name="description" content="Does things fast."></head></html>'
        assert.strictEqual(extractTitle(html), 'My Tool')
        assert.strictEqual(extractMetaDescription(html), 'Does things fast.')
    })

    it('counts story words for the 80–150w guidance', () => {
        assert.strictEqual(countWords('  hello   world '), 2)
    })
})

describe('SSRF guard', () => {
    it('blocks loopback and internal hostnames', () => {
        assert.strictEqual(isBlockedHostname('localhost'), true)
        assert.strictEqual(isBlockedHostname('app.internal'), true)
        assert.strictEqual(isBlockedHostname('169.254.169.254'), true)
        assert.strictEqual(isBlockedHostname('[::ffff:127.0.0.1]'), true)
        assert.strictEqual(isBlockedHostname('[::ffff:7f00:1]'), true)
        assert.strictEqual(isBlockedHostname('fe81::1'), true)
        assert.strictEqual(isBlockedHostname('100.64.0.1'), true)
        assert.strictEqual(isBlockedHostname('example.com'), false)
    })

    it('blocks private IPs, allows public ones', () => {
        assert.strictEqual(isPrivateIp('10.0.0.1'), true)
        assert.strictEqual(isPrivateIp('192.168.1.1'), true)
        assert.strictEqual(isPrivateIp('127.0.0.1'), true)
        assert.strictEqual(isPrivateIp('100.64.0.1'), true)
        assert.strictEqual(isPrivateIp('::ffff:7f00:1'), true)
        assert.strictEqual(isPrivateIp('::ffff:a9fe:a9fe'), true)
        assert.strictEqual(isPrivateIp('0:0:0:0:0:0:0:1'), true)
        assert.strictEqual(isPrivateIp('fe81::1'), true)
        assert.strictEqual(isPrivateIp('::127.0.0.1'), true)
        assert.strictEqual(isPrivateIp('64:ff9b::7f00:1'), true)
        assert.strictEqual(isPrivateIp('8.8.8.8'), false)
        assert.strictEqual(isPrivateIp('1.1.1.1'), false)
        assert.strictEqual(isPrivateIp('93.184.216.34'), false)
        assert.strictEqual(isPrivateIp('2606:2800:220:1:248:1893:25c8:1946'), false)
    })
})
