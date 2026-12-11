import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    fetchLiveNewsletterIssue,
    readNewsletterSlug,
    safeIssueHref,
} from './newsletter-issue-shell'

function entry(name: string) {
    return { name, tagline: `${name} tagline`, url: `https://example.com/${name.toLowerCase()}` }
}

function validIssue(overrides: Record<string, unknown> = {}) {
    return {
        number: 12,
        slug: 'issue-12',
        subject: 'Issue twelve roundup',
        date: '2026-12-06',
        rising: [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')],
        deals: [entry('D1'), entry('D2'), entry('D3')],
        underdog: entry('U1'),
        ...overrides,
    }
}

describe('readNewsletterSlug', () => {
    it('extracts a valid issue slug', () => {
        assert.strictEqual(readNewsletterSlug('/newsletter/issue-12'), 'issue-12')
        assert.strictEqual(readNewsletterSlug('/newsletter/issue-12/'), 'issue-12')
        assert.strictEqual(readNewsletterSlug('/newsletter/issue-12?utm_source=email'), 'issue-12')
    })

    it('rejects reserved newsletter routes and bare /newsletter', () => {
        assert.strictEqual(readNewsletterSlug('/newsletter'), null)
        assert.strictEqual(readNewsletterSlug('/newsletter/'), null)
        assert.strictEqual(readNewsletterSlug('/newsletter/confirm'), null)
        assert.strictEqual(readNewsletterSlug('/newsletter/unsubscribe'), null)
        assert.strictEqual(readNewsletterSlug('/newsletter/issue'), null)
        assert.strictEqual(readNewsletterSlug('/newsletter/issue/index'), null)
    })
})

describe('safeIssueHref', () => {
    it('allows https, http, and root-relative URLs', () => {
        assert.strictEqual(safeIssueHref('https://example.com/a'), 'https://example.com/a')
        assert.strictEqual(safeIssueHref('/pricing'), '/pricing')
    })

    it('falls back to /newsletter on unsafe schemes', () => {
        assert.strictEqual(safeIssueHref('javascript:alert(1)'), '/newsletter')
        assert.strictEqual(safeIssueHref('data:text/html,hi'), '/newsletter')
    })
})

describe('fetchLiveNewsletterIssue', () => {
    it('fetches and validates a complete 5-3-1 issue through parseArchiveIssue', async () => {
        const seen: string[] = []
        const outcome = await fetchLiveNewsletterIssue('issue-12', {
            apiBase: 'https://api.example.test/',
            fetchImpl: (async (url: string) => {
                seen.push(url)
                return new Response(JSON.stringify({ ok: true, issue: validIssue() }), { status: 200 })
            }) as unknown as typeof fetch,
        })
        assert.deepStrictEqual(seen, ['https://api.example.test/api/newsletter/issues/issue-12'])
        assert.strictEqual(outcome.state, 'ok')
        if (outcome.state === 'ok') {
            assert.strictEqual(outcome.issue.slug, 'issue-12')
            assert.strictEqual(outcome.issue.rising.length, 5)
            assert.strictEqual(outcome.issue.deals.length, 3)
        }
    })

    it('returns not_found on 404 or null slug', async () => {
        const missing = await fetchLiveNewsletterIssue(null, { apiBase: 'https://api.example.test' })
        assert.strictEqual(missing.state, 'not_found')

        const fourOhFour = await fetchLiveNewsletterIssue('missing-slug', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => new Response(JSON.stringify({ error: 'not_found' }), { status: 404 })) as unknown as typeof fetch,
        })
        assert.strictEqual(fourOhFour.state, 'not_found')
    })

    it('rejects a malformed partial issue instead of rendering it', async () => {
        const outcome = await fetchLiveNewsletterIssue('broken-issue', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () =>
                new Response(
                    JSON.stringify({ ok: true, issue: validIssue({ rising: [entry('R1')] }) }),
                    { status: 200 },
                )) as unknown as typeof fetch,
        })
        assert.strictEqual(outcome.state, 'invalid')
    })

    it('returns server_error on 500 and network_error on dropped connection', async () => {
        const serverErr = await fetchLiveNewsletterIssue('issue-12', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => new Response('{}', { status: 500 })) as unknown as typeof fetch,
        })
        assert.strictEqual(serverErr.state, 'server_error')

        const netErr = await fetchLiveNewsletterIssue('issue-12', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => {
                throw new Error('offline')
            }) as unknown as typeof fetch,
        })
        assert.strictEqual(netErr.state, 'network_error')
    })
})
