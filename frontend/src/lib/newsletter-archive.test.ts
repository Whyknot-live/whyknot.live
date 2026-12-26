import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    fetchIssueRows,
    mergeIssues,
    parseArchiveIssue,
    type ArchiveIssue,
} from './newsletter-archive'
import * as archiveModule from './newsletter-archive'

function entry(name: string, overrides: Record<string, unknown> = {}) {
    return {
        name,
        tagline: `${name} tagline`,
        url: `https://example.com/${name.toLowerCase()}`,
        ...overrides,
    }
}

function issue(overrides: Record<string, unknown> = {}) {
    return {
        number: 4,
        slug: 'issue-4',
        subject: 'The fourth roundup',
        date: '2026-12-06',
        rising: [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')],
        deals: [entry('D1'), entry('D2'), entry('D3')],
        underdog: entry('U1'),
        ...overrides,
    }
}

describe('parseArchiveIssue', () => {
    it('accepts a complete 5-3-1 issue', () => {
        const parsed = parseArchiveIssue(issue())
        assert.ok(parsed)
        assert.strictEqual(parsed.number, 4)
        assert.strictEqual(parsed.slug, 'issue-4')
        assert.strictEqual(parsed.rising.length, 5)
        assert.strictEqual(parsed.deals.length, 3)
        assert.strictEqual(parsed.underdog.name, 'U1')
    })

    it('keeps optional entry fields it was given', () => {
        const parsed = parseArchiveIssue(
            issue({
                rising: [
                    entry('R1', { score: 91, votes: 12, sponsored: true, blurb: 'why it rose' }),
                    entry('R2'),
                    entry('R3'),
                    entry('R4'),
                    entry('R5'),
                ],
            })
        )
        assert.ok(parsed)
        assert.strictEqual(parsed.rising[0].score, 91)
        assert.strictEqual(parsed.rising[0].votes, 12)
        assert.strictEqual(parsed.rising[0].sponsored, true)
        assert.strictEqual(parsed.rising[0].blurb, 'why it rose')
    })

    // Negative controls: an incomplete issue is dropped, never rendered with sections missing.
    it('drops an issue whose date is not YYYY-MM-DD', () => {
        assert.strictEqual(parseArchiveIssue(issue({ date: '6 Dec 2026' })), null)
        assert.strictEqual(parseArchiveIssue(issue({ date: '' })), null)
    })

    it('drops an issue whose number is not a positive integer', () => {
        assert.strictEqual(parseArchiveIssue(issue({ number: '4' })), null)
        assert.strictEqual(parseArchiveIssue(issue({ number: 0 })), null)
        assert.strictEqual(parseArchiveIssue(issue({ number: 4.5 })), null)
    })

    it('drops an issue with 4 rising entries', () => {
        assert.strictEqual(
            parseArchiveIssue(issue({ rising: [entry('R1'), entry('R2'), entry('R3'), entry('R4')] })),
            null
        )
    })

    it('drops an issue whose rising list holds an unusable entry', () => {
        assert.strictEqual(
            parseArchiveIssue(issue({ rising: [entry('R1'), { name: 'no url' }, entry('R3'), entry('R4'), entry('R5')] })),
            null
        )
    })

    it('drops an issue with 2 deals', () => {
        assert.strictEqual(parseArchiveIssue(issue({ deals: [entry('D1'), entry('D2')] })), null)
    })

    it('drops an issue without a usable underdog', () => {
        assert.strictEqual(parseArchiveIssue(issue({ underdog: { name: 'U1', tagline: 't' } })), null)
        assert.strictEqual(parseArchiveIssue(issue({ underdog: undefined })), null)
    })

    it('drops the whole issue when any stored link could run code or leak credentials', () => {
        assert.strictEqual(parseArchiveIssue(issue({ underdog: entry('U1', { url: 'javascript:alert(1)' }) })), null)
        assert.strictEqual(parseArchiveIssue(issue({ deals: [entry('D1', { url: 'https://editor:secret@example.com/' }), entry('D2'), entry('D3')] })), null)
        assert.strictEqual(parseArchiveIssue(issue({ sponsor: { name: 'Sponsor', tagline: 'Paid slot', url: 'javascript:alert(1)', sponsored: true } })), null)
        assert.ok(parseArchiveIssue(issue()))
    })

    it('drops an issue without a slug or subject', () => {
        assert.strictEqual(parseArchiveIssue(issue({ slug: '   ' })), null)
        assert.strictEqual(parseArchiveIssue(issue({ subject: undefined })), null)
    })
})

function seedIssue(overrides: Partial<ArchiveIssue> = {}): ArchiveIssue {
    return {
        number: 2,
        slug: 'seed-two',
        subject: 'Seed two',
        date: '2026-11-22',
        rising: [entry('S1'), entry('S2'), entry('S3'), entry('S4'), entry('S5')],
        deals: [entry('SD1'), entry('SD2'), entry('SD3')],
        underdog: entry('SU'),
        ...overrides,
    }
}

describe('mergeIssues', () => {
    it('appends an API-only issue and sorts newest first', () => {
        const merged = mergeIssues([seedIssue()], [issue()])
        assert.deepStrictEqual(
            merged.map((i) => i.number),
            [4, 2]
        )
        assert.strictEqual(merged[0].slug, 'issue-4')
    })

    it('replaces a seed issue in place by slug', () => {
        const merged = mergeIssues(
            [seedIssue({ slug: 'issue-4', subject: 'Old wording' })],
            [issue({ subject: 'Store wording' })]
        )
        assert.strictEqual(merged.length, 1)
        assert.strictEqual(merged[0].subject, 'Store wording')
    })

    it('never shows one slug twice when the payload repeats it', () => {
        const merged = mergeIssues([], [issue(), issue({ subject: 'duplicate' })])
        assert.strictEqual(merged.length, 1)
        assert.strictEqual(merged[0].subject, 'The fourth roundup')
    })

    it('keeps the seed row when the API row is invalid', () => {
        const merged = mergeIssues([seedIssue()], [issue({ rising: [entry('only one')] })])
        assert.strictEqual(merged.length, 1)
        assert.strictEqual(merged[0].slug, 'seed-two')
    })

    it('returns the seed unchanged when there are no rows', () => {
        const seed = [seedIssue(), seedIssue({ slug: 'seed-three', number: 3 })]
        assert.deepStrictEqual(mergeIssues(seed, []).map((i) => i.slug), ['seed-three', 'seed-two'])
    })
})

describe('fetchIssueRows', () => {
    it('reads the issue list from the API', async () => {
        const seen: string[] = []
        const rows = await fetchIssueRows('https://api.example.test/', (async (url: string) => {
            seen.push(url)
            return new Response(JSON.stringify({ ok: true, issues: [issue()] }), { status: 200 })
        }) as unknown as typeof fetch)
        assert.deepStrictEqual(seen, ['https://api.example.test/api/newsletter/issues?limit=50'])
        assert.ok(rows)
        assert.strictEqual(rows.length, 1)
    })

    // Negative controls: a store that cannot answer must fall back to the seed, never blank the page.
    it('returns null on a 500', async () => {
        const rows = await fetchIssueRows('https://api.example.test', (async () =>
            new Response('{}', { status: 500 })) as unknown as typeof fetch)
        assert.strictEqual(rows, null)
    })

    it('returns null when the connection drops', async () => {
        const rows = await fetchIssueRows('https://api.example.test', (async () => {
            throw new Error('ECONNREFUSED')
        }) as unknown as typeof fetch)
        assert.strictEqual(rows, null)
    })

    it('returns null when the body is not a list', async () => {
        const rows = await fetchIssueRows('https://api.example.test', (async () =>
            new Response(JSON.stringify({ ok: true, issues: 'nope' }), { status: 200 })) as unknown as typeof fetch)
        assert.strictEqual(rows, null)
    })

    it('returns null for an unset base without calling fetch', async () => {
        let called = false
        const rows = await fetchIssueRows('   ', (async () => {
            called = true
            return new Response('{}', { status: 200 })
        }) as unknown as typeof fetch)
        assert.strictEqual(rows, null)
        assert.strictEqual(called, false)
    })
})

// The archive is rendered on several pages. One endpoint, one request: the global rate limit is
// 100/min (docs/API.md:34), and a per-page fetch 429s a long archive and silently ships it short.
describe('fetchIssueRows build safety', () => {
    it('fetches once across fifty page renders and asks for a timeout', async () => {
        let calls = 0
        let sawSignal: AbortSignal | undefined
        const stub = (async (_url: string, init?: RequestInit) => {
            calls += 1
            sawSignal = init?.signal ?? undefined
            return new Response(JSON.stringify({ ok: true, issues: [issue()] }), { status: 200 })
        }) as unknown as typeof fetch
        const results = await Promise.all(
            Array.from({ length: 50 }, () => fetchIssueRows('https://build.example', stub))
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
                return new Response(JSON.stringify({ ok: true, issues: [issue()] }), { status: 200 })
            }
            throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
        }) as unknown as typeof fetch
        for (let i = 0; i < 50; i += 1) {
            assert.strictEqual(await fetchIssueRows('https://slow.example', stub, (line) => lines.push(line)), null)
        }
        assert.strictEqual(lines.length, 1)
    })

    it('says when a full page may have dropped an older issue', async () => {
        const lines: string[] = []
        const full = Array.from({ length: 50 }, (_, i) => issue({ number: 100 - i, slug: `issue-${100 - i}` }))
        const stub = (async () => new Response(JSON.stringify({ ok: true, issues: full }), { status: 200 })) as unknown as typeof fetch
        const rows = await fetchIssueRows('https://full.example', stub, (line) => lines.push(line))
        assert.strictEqual(rows?.length, 50)
        assert.ok(lines.some((line) => /older issue/i.test(line)), `no truncation line in ${JSON.stringify(lines)}`)
    })
})

// A malformed checked-in seed row used to reach the page unvalidated and render a half issue.
describe('parseArchiveIssues — the seed gets the same parser as the API', () => {
    const parse = (archiveModule as unknown as { parseArchiveIssues?: (rows: unknown[]) => ArchiveIssue[] }).parseArchiveIssues

    it('drops an incomplete seed row and keeps the complete one', () => {
        if (!parse) throw new TypeError('parseArchiveIssues is not exported by newsletter-archive')
        const rows = parse([issue(), { number: 5, slug: 'issue-5', subject: 'Half an issue' }])
        assert.strictEqual(rows.length, 1)
        assert.strictEqual(rows[0].slug, 'issue-4')
    })

    it('dedupes a slug that arrives twice', () => {
        if (!parse) throw new TypeError('parseArchiveIssues is not exported by newsletter-archive')
        const rows = parse([issue(), issue()])
        assert.strictEqual(rows.length, 1)
    })
})
