import { isNewBadgeFresh, shownBadgeFor } from './launch-badge'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    fetchCatalogLaunches,
    launchFromPublic,
    mergeLaunches,
    parsePublicLaunch,
    type LaunchLike,
} from './catalog-merge'

const now = new Date('2026-12-03T12:00:00Z')

function row(overrides: Record<string, unknown> = {}) {
    return {
        slug: 'arcade-atlas',
        name: 'Arcade Atlas',
        tagline: 'A map of every arcade still standing',
        url: 'https://arcade.example',
        topics: ['maps', 'games'],
        makerHandle: 'jo',
        slotDate: '2026-12-01',
        publishedAt: '2026-11-30T10:00:00.000Z',
        status: 'approved',
        ...overrides,
    }
}

function staticLaunch(overrides: Partial<LaunchLike> = {}): LaunchLike {
    return {
        slug: 'static-one',
        name: 'Static One',
        tagline: 'Already on the board',
        maker: 'Pat',
        votes: 12,
        comments: 3,
        rank: 1,
        badge: 'Screened',
        verified: false,
        sponsored: false,
        publishedAt: new Date('2026-12-02T00:00:00Z'),
        status: 'live',
        ...overrides,
    }
}

describe('parsePublicLaunch', () => {
    it('reads an approved row', () => {
        const launch = parsePublicLaunch(row())
        assert.ok(launch)
        assert.strictEqual(launch.slug, 'arcade-atlas')
        assert.deepStrictEqual(launch.topics, ['maps', 'games'])
    })

    // Negative control: the site is the last gate before a page exists, so it refuses anything the
    // server should not have sent rather than trusting the payload.
    it('refuses a row that says it is not approved', () => {
        for (const status of ['queued', 'rejected', 'changes_requested']) {
            assert.strictEqual(parsePublicLaunch(row({ status })), null, status)
        }
    })

    it('refuses a half-written row', () => {
        assert.strictEqual(parsePublicLaunch(row({ slug: '' })), null)
        assert.strictEqual(parsePublicLaunch(row({ name: '   ' })), null)
        assert.strictEqual(parsePublicLaunch(row({ tagline: undefined })), null)
        assert.strictEqual(parsePublicLaunch(null), null)
        assert.strictEqual(parsePublicLaunch('nope'), null)
    })

    it('drops a slot day that is not a plain YYYY-MM-DD', () => {
        assert.strictEqual(parsePublicLaunch(row({ slotDate: '01/12/2026' }))?.slotDate, null)
        assert.strictEqual(parsePublicLaunch(row({ slotDate: '2026-12-01T00:00:00Z' }))?.slotDate, null)
    })

    it('drops topics that are not text', () => {
        const launch = parsePublicLaunch(row({ topics: ['maps', 7, null, ' games '] }))
        assert.deepStrictEqual(launch?.topics, ['maps', ' games '])
    })

    // The board ranks on these, so a stored value we cannot add up must not reach it as NaN, a
    // string or a negative. A source with no published weight is dropped, not carried.
    it('reads counts, and refuses ones that are not counts', () => {
        const counted = parsePublicLaunch(row({ votes: 7, comments: 2 }))
        assert.strictEqual(counted?.votes, 7)
        assert.strictEqual(counted?.comments, 2)

        const refused = parsePublicLaunch(
            row({ votes: -3, comments: '12' })
        )
        assert.strictEqual(refused?.votes, 0)
        assert.strictEqual(refused?.comments, 0)
    })
})

describe('launchFromPublic', () => {
    it('never invents votes or a screening badge', () => {
        const launch = launchFromPublic(parsePublicLaunch(row())!, 4, now)
        assert.strictEqual(launch.votes, 0)
        assert.strictEqual(launch.comments, 0)
        assert.strictEqual(launch.badge, 'New')
        assert.strictEqual(launch.verified, false)
        assert.strictEqual(launch.sponsored, false)
        assert.strictEqual(launch.rank, 4)
    })

    it('marks a launch whose slot day is still ahead as scheduled', () => {
        const launch = launchFromPublic(parsePublicLaunch(row({ slotDate: '2026-12-20' }))!, 1, now)
        assert.strictEqual(launch.status, 'scheduled')
    })

    it('marks today and the past as live', () => {
        assert.strictEqual(launchFromPublic(parsePublicLaunch(row({ slotDate: '2026-12-03' }))!, 1, now).status, 'live')
        assert.strictEqual(launchFromPublic(parsePublicLaunch(row({ slotDate: '2026-11-01' }))!, 1, now).status, 'live')
    })

    it('falls back to the stored published date when there is no slot day', () => {
        const launch = launchFromPublic(parsePublicLaunch(row({ slotDate: null }))!, 1, now)
        assert.strictEqual(launch.publishedAt.toISOString(), '2026-11-30T10:00:00.000Z')
    })

    it('refuses to place a launch with no date at all', () => {
        const parsed = parsePublicLaunch(row({ slotDate: null, publishedAt: null }))
        assert.ok(parsed)
        assert.throws(() => launchFromPublic(parsed!, 1, now))
    })

    // AUDIT-1213 M3: 'New' only inside the current ISO week (Monday 00:00 UTC
    // inclusive to now) — the calendar week the Week board and weekly winners
    // use (launch-boards.ts CLOCKS.week). `now` here is Thu 2026-12-03, so
    // this week's Monday is 2026-11-30.
    it('badges only launches from this ISO week as New', () => {
        const fresh = (slotDate: string) => launchFromPublic(parsePublicLaunch(row({ slotDate }))!, 1, now).badge
        assert.strictEqual(fresh('2026-12-03'), 'New')
        assert.strictEqual(fresh('2026-12-01'), 'New')
        // Boundary (inclusive): exactly this week's Monday 00:00 UTC.
        assert.strictEqual(fresh('2026-11-30'), 'New')
        // One day before the boundary: last Sunday. A trailing-7-day window
        // would still badge this 4-day-old row; the calendar week must not,
        // because last week's winner is already a past winner on Thursday.
        assert.strictEqual(fresh('2026-11-29'), null)
        // A spring archive row is never New.
        assert.strictEqual(fresh('2026-03-16'), null)
    })

    it('pins the boundary at millisecond precision on the publishedAt fallback', () => {
        const at = (publishedAt: string) =>
            launchFromPublic(parsePublicLaunch(row({ slotDate: null, publishedAt }))!, 1, now).badge
        assert.strictEqual(at('2026-11-30T00:00:00.000Z'), 'New')
        assert.strictEqual(at('2026-11-29T23:59:59.999Z'), null)
        assert.strictEqual(at('2026-12-03T12:00:00.000Z'), 'New')
    })

    it('never badges a future slot as New', () => {
        const launch = launchFromPublic(parsePublicLaunch(row({ slotDate: '2026-12-20' }))!, 1, now)
        assert.strictEqual(launch.status, 'scheduled')
        assert.strictEqual(launch.badge, null)
    })

    // Negative control: no usable date is a throw (the row is dropped by
    // mergeLaunches), never a default-on 'New'.
    it('never defaults a dateless or invalid-date row to New', () => {
        const parsed = parsePublicLaunch(row({ slotDate: null, publishedAt: 'not-a-date' }))
        assert.ok(parsed)
        assert.strictEqual(parsed.publishedAt, null)
        assert.throws(() => launchFromPublic(parsed!, 1, now))
    })
})

describe('mergeLaunches', () => {
    it('appends a store-only launch after the curated list, with the next rank', () => {
        const merged = mergeLaunches([staticLaunch()], [row()], now)
        assert.deepStrictEqual(merged.map((launch) => launch.slug), ['static-one', 'arcade-atlas'])
        assert.strictEqual(merged[0].rank, 1)
        assert.strictEqual(merged[1].rank, 2)
    })

    it('lets the store replace a curated entry in place and keep its placement', () => {
        const merged = mergeLaunches(
            [staticLaunch({ slug: 'arcade-atlas', name: 'Old Wording', rank: 7, votes: 40, badge: "Editor's Pick" })],
            [row({ name: 'Arcade Atlas', tagline: 'The new wording', votes: 3 })],
            now
        )
        assert.strictEqual(merged.length, 1)
        assert.strictEqual(merged[0].name, 'Arcade Atlas')
        assert.strictEqual(merged[0].tagline, 'The new wording')
        assert.strictEqual(merged[0].rank, 7)
        assert.strictEqual(merged[0].badge, "Editor's Pick")
        // The counts are the store's, not the curated seed: a vote nobody cast is not a vote.
        assert.strictEqual(merged[0].votes, 3)
    })

    // Negative control: the same slug twice from the store must never make two cards.
    it('never shows one launch twice', () => {
        const merged = mergeLaunches([staticLaunch()], [row(), row({ name: 'Arcade Atlas again' })], now)
        const slugs = merged.map((launch) => launch.slug)
        assert.deepStrictEqual(slugs, ['static-one', 'arcade-atlas'])
        assert.strictEqual(merged[1].name, 'Arcade Atlas')
    })

    it('keeps the curated list when the store returns nothing usable', () => {
        const staticList = [staticLaunch()]
        assert.deepStrictEqual(mergeLaunches(staticList, [], now), staticList)
        assert.deepStrictEqual(
            mergeLaunches(staticList, [row({ slug: '' }), null, row({ status: 'queued' })], now),
            staticList
        )
    })

    // AUDIT-1213 M3: an old store row appended after the curated list keeps
    // no badge at all — the default-on 'New' is gone at merge level too.
    it('appends an old store launch with no New badge', () => {
        const merged = mergeLaunches(
            [staticLaunch()],
            [row({ slug: 'spring-archive', name: 'Spring Archive', slotDate: '2026-03-16' })],
            now
        )
        assert.deepStrictEqual(merged.map((launch) => launch.slug), ['static-one', 'spring-archive'])
        assert.strictEqual(merged[1].badge, null)
    })

    it('drops a row with no date instead of leading the board with it', () => {
        const merged = mergeLaunches([staticLaunch()], [row({ slotDate: null, publishedAt: null }), row({ slug: 'b', name: 'B' })], now)
        assert.deepStrictEqual(merged.map((launch) => launch.slug), ['static-one', 'b'])
    })
})

describe('fetchCatalogLaunches', () => {
    it('reads the approved list from the API', async () => {
        const seen: string[] = []
        const rows = await fetchCatalogLaunches('https://api.example.test/', (async (url: string) => {
            seen.push(url)
            return new Response(JSON.stringify({ launches: [row()] }), { status: 200 })
        }) as unknown as typeof fetch)
        assert.deepStrictEqual(seen, ['https://api.example.test/api/launches?limit=60'])
        assert.strictEqual(Array.isArray(rows), true)
        assert.strictEqual((rows as unknown[]).length, 1)
    })

    // Negative control: a build never fails because a store is down; the caller falls back.
    it('returns null on a server error, a bad body, a dropped connection or no base', async () => {
        const failing = (async () => new Response('boom', { status: 500 })) as unknown as typeof fetch
        const garbage = (async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch
        const offline = (async () => {
            throw new Error('fetch failed')
        }) as unknown as typeof fetch
        const wrongShape = (async () => new Response(JSON.stringify({ items: [] }), { status: 200 })) as unknown as typeof fetch
        assert.strictEqual(await fetchCatalogLaunches('https://api.example.test', failing), null)
        assert.strictEqual(await fetchCatalogLaunches('https://api.example.test', garbage), null)
        assert.strictEqual(await fetchCatalogLaunches('https://api.example.test', offline), null)
        assert.strictEqual(await fetchCatalogLaunches('https://api.example.test', wrongShape), null)
        assert.strictEqual(await fetchCatalogLaunches('   '), null)
    })
})

// A build renders many pages, each asking for the launch board. One endpoint, one request: the
// global rate limit is 100/min (docs/API.md:34), so per-page fetches 429 a large catalogue and
// silently ship a board with launches missing. The timeout stops a half-open socket hanging it.
describe('fetchCatalogLaunches build safety', () => {
    it('fetches once across fifty page renders and asks for a timeout', async () => {
        let calls = 0
        let sawSignal: AbortSignal | undefined
        const stub = (async (_url: string, init?: RequestInit) => {
            calls += 1
            sawSignal = init?.signal ?? undefined
            return new Response(JSON.stringify({ launches: [row()] }), { status: 200 })
        }) as unknown as typeof fetch
        const results = await Promise.all(
            Array.from({ length: 50 }, () => fetchCatalogLaunches('https://build.example', stub))
        )
        assert.strictEqual(calls, 1)
        assert.ok(results.every((rows) => Array.isArray(rows) && rows.length === 1))
        assert.ok(sawSignal instanceof AbortSignal)
    })

    // The stub answers successfully when the request carries no signal, so deleting
    // `AbortSignal.timeout` from the fetch options makes this test fail rather than pass.
    it('returns the fallback and prints one line when the socket times out', async () => {
        const lines: string[] = []
        const stub = (async (_url: string, init?: RequestInit) => {
            if (!(init?.signal instanceof AbortSignal)) {
                return new Response(JSON.stringify({ launches: [row()] }), { status: 200 })
            }
            throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
        }) as unknown as typeof fetch
        for (let i = 0; i < 50; i += 1) {
            assert.strictEqual(await fetchCatalogLaunches('https://slow.example', stub, (line) => lines.push(line)), null)
        }
        assert.strictEqual(lines.length, 1)
    })

    it('reads until a short page with one shared timeout signal', async () => {
        const seen: string[] = []
        const signals = new Set<AbortSignal>()
        const lines: string[] = []
        const full = Array.from({ length: 60 }, (_, i) => row({ slug: `launch-${i}`, name: `Launch ${i}` }))
        const stub = (async (url: string, init?: RequestInit) => {
            seen.push(url)
            if (init?.signal) signals.add(init.signal)
            const offset = Number(new URL(url).searchParams.get('offset') ?? 0)
            const launches = offset === 0 ? full : [row({ slug: 'older-launch' })]
            return new Response(JSON.stringify({ launches }), { status: 200 })
        }) as unknown as typeof fetch
        const rows = await fetchCatalogLaunches('https://paged.example', stub, (line) => lines.push(line))
        assert.strictEqual(rows?.length, 61)
        assert.deepStrictEqual(seen, [
            'https://paged.example/api/launches?limit=60',
            'https://paged.example/api/launches?limit=60&offset=60',
        ])
        assert.strictEqual(signals.size, 1)
        assert.deepStrictEqual(lines, [])
    })

    it('keeps earlier pages and prints one line when a later page fails', async () => {
        const lines: string[] = []
        let calls = 0
        const full = Array.from({ length: 60 }, (_, i) => row({ slug: `launch-${i}` }))
        const stub = (async () => {
            calls += 1
            return calls === 1
                ? new Response(JSON.stringify({ launches: full }), { status: 200 })
                : new Response('unavailable', { status: 503 })
        }) as unknown as typeof fetch
        const rows = await fetchCatalogLaunches('https://partial.example', stub, (line) => lines.push(line))
        assert.strictEqual(rows?.length, 60)
        assert.strictEqual(calls, 2)
        assert.strictEqual(lines.length, 1)
        assert.match(lines[0], /keeping 60 launches already read/)
    })

    it('stops after fifty full pages and warns once about possible truncation', async () => {
        const lines: string[] = []
        let calls = 0
        const stub = (async (url: string) => {
            calls += 1
            const offset = Number(new URL(url).searchParams.get('offset') ?? 0)
            const launches = Array.from({ length: 60 }, (_, i) => row({ slug: `launch-${offset + i}` }))
            return new Response(JSON.stringify({ launches }), { status: 200 })
        }) as unknown as typeof fetch
        const rows = await fetchCatalogLaunches('https://capped.example', stub, (line) => lines.push(line))
        assert.strictEqual(rows?.length, 3000)
        assert.strictEqual(calls, 50)
        assert.strictEqual(lines.length, 1)
        assert.match(lines[0], /older launch/)
    })
})

// Joined from launch-badge.test.ts
;(() => {

// AUDIT-1213 M3: the 'New' badge is windowed to the current ISO week
// (Monday 00:00 UTC inclusive to now — the Week board's clock,
// launch-boards.ts CLOCKS.week). Rows from static/promoted sources carry a
// stored 'New' badge forever; the render mapping must stop showing it once
// the week rolls, and must never default-on without date evidence.
const now = new Date('2026-12-03T12:00:00Z') // Thu; this week's Monday is 2026-11-30

describe('isNewBadgeFresh', () => {
    it('is inclusive at this Monday 00:00 UTC and exclusive before it', () => {
        assert.strictEqual(isNewBadgeFresh(new Date('2026-11-30T00:00:00.000Z'), now), true)
        assert.strictEqual(isNewBadgeFresh(new Date('2026-11-29T23:59:59.999Z'), now), false)
        assert.strictEqual(isNewBadgeFresh(new Date('2026-11-29T00:00:00.000Z'), now), false)
    })

    it('covers this week up to now, and nothing after now', () => {
        assert.strictEqual(isNewBadgeFresh(now, now), true)
        assert.strictEqual(isNewBadgeFresh('2026-12-02T10:00:00.000Z', now), true)
        assert.strictEqual(isNewBadgeFresh('2026-12-03T12:00:01.000Z', now), false)
        assert.strictEqual(isNewBadgeFresh('2026-12-04T00:00:00.000Z', now), false)
    })

    // Negative control: no date evidence, no badge — never default-on.
    it('is false for missing or invalid dates', () => {
        assert.strictEqual(isNewBadgeFresh(null, now), false)
        assert.strictEqual(isNewBadgeFresh(undefined, now), false)
        assert.strictEqual(isNewBadgeFresh('not-a-date', now), false)
        assert.strictEqual(isNewBadgeFresh(new Date('not-a-date'), now), false)
    })
})

describe('shownBadgeFor with the New window', () => {
    const row = (badge: 'New' | 'Screened' | 'Verified' | "Editor's Pick" | null, publishedAt: string, sponsored = false) => ({
        badge,
        sponsored,
        publishedAt: new Date(publishedAt),
    })

    it('shows New inside the window and nothing outside it', () => {
        assert.strictEqual(shownBadgeFor(row('New', '2026-12-01T00:00:00.000Z'), now), 'New')
        assert.strictEqual(shownBadgeFor(row('New', '2026-11-30T00:00:00.000Z'), now), 'New')
        assert.strictEqual(shownBadgeFor(row('New', '2026-11-29T23:59:59.999Z'), now), null)
        assert.strictEqual(shownBadgeFor(row('New', '2026-03-16T00:00:00.000Z'), now), null)
    })

    it('windows only New: older Screened/Verified/Editor rows keep their badge', () => {
        assert.strictEqual(shownBadgeFor(row('Screened', '2026-03-16T00:00:00.000Z'), now), 'Screened')
        assert.strictEqual(shownBadgeFor(row('Verified', '2026-03-16T00:00:00.000Z'), now), 'Verified')
        assert.strictEqual(shownBadgeFor(row("Editor's Pick", '2026-03-16T00:00:00.000Z'), now), "Editor's Pick")
    })

    it('keeps Sponsored outranking a stale New, and a null badge null', () => {
        assert.strictEqual(shownBadgeFor(row('New', '2026-03-16T00:00:00.000Z', true), now), 'Sponsored')
        assert.strictEqual(shownBadgeFor(row(null, '2026-12-01T00:00:00.000Z'), now), null)
    })
})
})()
