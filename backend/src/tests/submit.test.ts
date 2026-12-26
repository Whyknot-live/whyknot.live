import { createSlotsRouter, type SlotsDb } from '../routes/slots'
import { type SlotAvailability } from '../utils/submit'
import { isMonday } from '../utils/vote-rules'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    slugify,
    normalizeUrl,
    isTaglineValid,
    TAGLINE_MAX_LENGTH,
    SLOT_CAPACITY,
    toSlotDateString,
    buildAvailability,
    findNextFreeSlot,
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

    it('stops reading metadata after the first usable primary description', () => {
        const tag = (name: string, value: string) => `<meta name="${name}" content="${value}">`
        const html = tag('twitter:description', 'Fallback') + tag('description', ' Primary ') +
            Array.from({ length: 128 }, (_, i) => tag('theme-color', String(i))).join('')
        // Count matches materialized or consumed, not wall-clock timings.
        let tagsRead = 0
        const observed = {
            match(pattern: RegExp) {
                const found = html.match(pattern)
                tagsRead += found?.length ?? 0
                return found
            },
            *matchAll(pattern: RegExp) {
                for (const match of html.matchAll(pattern)) {
                    tagsRead++
                    yield match
                }
            },
        }
        assert.equal(extractMetaDescription(observed as unknown as string), 'Primary')
        assert.equal(tagsRead, 2)
        assert.equal(extractMetaDescription(tag('twitter:description', 'T') + tag('og:description', 'O') + tag('description', '   ')), 'O')
        assert.equal(extractMetaDescription(tag('og:description', 'first') + tag('og:description', 'later')), 'first')
        assert.equal(extractMetaDescription(tag('twitter:description', 'x'.repeat(510))).length, 500)
        assert.equal(extractMetaDescription('<html></html>'), '')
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

// Joined from slots-route.test.ts
;(() => {

const FIXED_NOW = new Date('2026-12-15T12:00:00.000Z')

interface FakeSlotsDb extends SlotsDb {
    seenPipelines: Array<Record<string, unknown>[]>
}

function fakeDb(rows: Array<{ _id: string; count: number }>): FakeSlotsDb {
    const seenPipelines: Array<Record<string, unknown>[]> = []
    return {
        seenPipelines,
        collection: () => ({
            aggregate: <T,>(pipeline: Record<string, unknown>[]) => {
                seenPipelines.push(pipeline)
                return {
                    toArray: async () => rows as unknown as T[],
                }
            },
        }),
    }
}

describe('GET /slots/availability', () => {
    it('defaults to 14 days and returns only uncapped Mondays with informational counts', async () => {
        const db = fakeDb([
            { _id: '2026-12-15', count: 100 },
            { _id: '2026-12-21', count: 2 },
            { _id: '2026-12-28', count: 5 },
        ])
        const router = createSlotsRouter({
            db: async () => db,
            now: () => FIXED_NOW,
        })

        const res = await router.request('/slots/availability')
        assert.equal(res.status, 200)

        const slots = (await res.json()) as SlotAvailability[]
        assert.deepEqual(
            slots.map((slot) => slot.date),
            ['2026-12-21', '2026-12-28'],
        )
        assert.ok(slots.every((slot) => isMonday(`${slot.date}T00:00:00Z`)))
        assert.ok(slots.every((slot) => slot.capacity === 0 && slot.available === 1))
        assert.deepEqual(slots.map((slot) => slot.taken), [2, 5])

        // The database window stays bounded even though free Mondays have no capacity limit.
        assert.equal(db.seenPipelines.length, 1)
        assert.deepEqual(db.seenPipelines[0][0], {
            $match: { slotDate: { $gte: '2026-12-15', $lt: '2026-12-29' } },
        })
    })

    it('supports custom valid days values and offers only the next eight Mondays for 60 days', async () => {
        const db = fakeDb([{ _id: '2026-12-21', count: 1 }])
        const router = createSlotsRouter({
            db: async () => db,
            now: () => FIXED_NOW,
        })

        const res5 = await router.request('/slots/availability?days=5')
        assert.equal(res5.status, 200)
        assert.deepEqual(await res5.json(), [])

        const res60 = await router.request('/slots/availability?days=60')
        assert.equal(res60.status, 200)
        const slots60 = (await res60.json()) as SlotAvailability[]
        assert.deepEqual(slots60.map((slot) => slot.date), [
            '2026-12-21',
            '2026-12-28',
            '2027-01-04',
            '2027-01-11',
            '2027-01-18',
            '2027-01-25',
            '2027-02-01',
            '2027-02-08',
        ])
        assert.equal(slots60[0].taken, 1)
        assert.ok(slots60.every((slot) => slot.available === 1))
    })

    it('offers exactly the eight valid submit Mondays on a Sunday too', async () => {
        const router = createSlotsRouter({
            db: async () => fakeDb([]),
            now: () => new Date('2026-12-20T12:00:00.000Z'),
        })
        const res = await router.request('/slots/availability?days=60')
        const slots = (await res.json()) as SlotAvailability[]
        assert.equal(slots.length, 8)
        assert.equal(slots[0].date, '2026-12-21')
        assert.equal(slots[7].date, '2027-02-08')
    })

    it('rejects invalid days parameters (0, 61, negative, non-numeric, float) with 400', async () => {
        let dbCalled = false
        const router = createSlotsRouter({
            db: async () => {
                dbCalled = true
                return fakeDb([])
            },
            now: () => FIXED_NOW,
        })

        for (const bad of ['0', '61', '-3', 'abc', '3.5']) {
            const res = await router.request(`/slots/availability?days=${encodeURIComponent(bad)}`)
            assert.equal(res.status, 400, `days=${bad} should return 400`)
            assert.deepEqual(await res.json(), { error: 'invalid_request' })
        }
        assert.equal(dbCalled, false)
    })

    it('returns 500 on database aggregation failure', async () => {
        const router = createSlotsRouter({
            db: async () => ({
                collection: () => ({
                    aggregate: () => ({
                        toArray: async () => {
                            throw new Error('Mongo aggregation failed')
                        },
                    }),
                }),
            }),
            now: () => FIXED_NOW,
        })

        const res = await router.request('/slots/availability?days=7')
        assert.equal(res.status, 500)
        assert.deepEqual(await res.json(), { error: 'server_error' })
    })
})
})()
