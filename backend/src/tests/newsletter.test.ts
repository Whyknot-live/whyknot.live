import { describe, it } from 'node:test'
import assert from 'node:assert'
// @ts-expect-error -- bun:test ships no types in this repo (no @types/bun); used only for the module mock below.
import { mock } from 'bun:test'
import {
    DEFAULT_ISSUES_PAGE,
    isValidNewsletterEmail,
    createUnsubscribeToken,
    verifyUnsubscribeToken,
    resendPendingConfirmation,
    reactivateUnsubscribedSubscriber,
    processNewsletterUnsubscribe,
    duplicateSubscribeStatus,
    type NewsletterSubscriberDoc,
} from '../routes/newsletter'
import newsletterRouter from '../routes/newsletter'
import { buildNewsletterHtml, buildNewsletterText } from '../templates/newsletter-531'
import type { NewsletterEntry } from '../templates/newsletter-531'
import {
    MAX_NEWSLETTER_SENDS_PER_RUN,
    buildIssueFromContent,
    issueArchiveDocument,
    sendIssueToSubscribers,
} from '../jobs/send-newsletter'
import { sendConfirmEmailIfEnabled, sendNewsletterEmail } from '../utils/email'

function entry(name: string, sponsored = false): NewsletterEntry {
    return { name, tagline: `${name} tagline`, url: `https://example.com/${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, sponsored }
}

describe('Newsletter email validation', () => {
    it('accepts valid emails', () => {
        assert.strictEqual(isValidNewsletterEmail('reader@example.com'), true)
        assert.strictEqual(isValidNewsletterEmail('a.b+tag@whyknot.live'), true)
    })

    it('rejects invalid emails', () => {
        assert.strictEqual(isValidNewsletterEmail('not-an-email'), false)
        assert.strictEqual(isValidNewsletterEmail(''), false)
        assert.strictEqual(isValidNewsletterEmail(null), false)
        assert.strictEqual(isValidNewsletterEmail(undefined), false)
        assert.strictEqual(isValidNewsletterEmail('a'.repeat(250) + '@x.com'), false)
    })
})

describe('Newsletter 5-3-1 assembler', () => {
    it('assembles 5 rising, 3 deals, 1 underdog', async () => {
        const rising = [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')]
        const deals = [entry('D1'), entry('D2'), entry('D3')]
        const underdog = entry('U1')
        const issue = await buildIssueFromContent(rising, deals, underdog, undefined, {
            number: 4,
            slug: 'issue-4-test',
            subject: 'Test issue',
            date: '2026-09-06',
        })
        assert.strictEqual(issue.rising.length, 5)
        assert.strictEqual(issue.deals.length, 3)
        assert.strictEqual(issue.underdog.name, 'U1')
        assert.strictEqual(issue.number, 4)
        assert.strictEqual(issue.slug, 'issue-4-test')
    })

    it('rejects wrong counts', async () => {
        await assert.rejects(() => buildIssueFromContent([entry('R1')], [entry('D1'), entry('D2'), entry('D3')], entry('U1')))
        await assert.rejects(() => buildIssueFromContent(
            [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')],
            [entry('D1')],
            entry('U1'),
        ))
    })
})

describe('Newsletter Sponsored label', () => {
    it('always renders a Sponsored label even with house (unsold) slot', async () => {
        const issue = await buildIssueFromContent(
            [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')],
            [entry('D1'), entry('D2'), entry('D3')],
            entry('U1'),
            undefined,
            { number: 1, slug: 'issue-1', subject: 'S', date: '2026-08-16' },
        )
        const html = buildNewsletterHtml(issue)
        const text = buildNewsletterText(issue)
        assert.ok(html.includes('Sponsored'), 'HTML must contain Sponsored label (house slot)')
        assert.ok(text.includes('Sponsored'), 'text must contain Sponsored label (house slot)')
    })

    it('labels sponsored deals inline', async () => {
        const issue = await buildIssueFromContent(
            [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')],
            [entry('D1', true), entry('D2'), entry('D3')],
            entry('U1'),
            { name: 'Acme', tagline: 'Paid slot', url: 'https://example.com/acme', sponsored: true },
            { number: 2, slug: 'issue-2', subject: 'S', date: '2026-08-23' },
        )
        const html = buildNewsletterHtml(issue)
        assert.ok(html.includes('Sponsored'), 'HTML must label sponsored deal')
        assert.ok(html.includes('Acme'), 'HTML must include paid sponsor name')
    })

    it('escapes untrusted content', async () => {
        const evil = await buildIssueFromContent(
            [entry('R1'), entry('R2'), entry('R3'), entry('R4'), { ...entry('R5'), name: '<script>alert(1)</script>' }],
            [entry('D1'), entry('D2'), entry('D3')],
            entry('U1'),
            undefined,
            { number: 3, slug: 'issue-3', subject: 'S', date: '2026-08-30' },
        )
        const html = buildNewsletterHtml(evil)
        assert.ok(!html.includes('<script>alert(1)</script>'), 'must escape entry names')
        assert.ok(html.includes('&lt;script&gt;'), 'must HTML-escape angle brackets')
    })
})

describe('Newsletter voice, monospace numbers, and footer spacing', () => {
    it('styles issue number, entry indices, scores, and votes in monospace tabular numerals', async () => {
        const issue = await buildIssueFromContent(
            [
                { ...entry('R1'), score: 94, votes: 128 },
                entry('R2'),
                entry('R3'),
                entry('R4'),
                entry('R5'),
            ],
            [{ ...entry('D1'), score: 88, votes: 64 }, entry('D2'), entry('D3')],
            { ...entry('U1'), score: 91, votes: 14 },
            undefined,
            { number: 12, slug: 'issue-12', subject: 'Weekly 5-3-1', date: '2026-12-06' },
        )
        const html = buildNewsletterHtml(issue)
        const text = buildNewsletterText(issue)

        assert.match(
            html,
            /<p style="[^"]*font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;[^"]*font-variant-numeric: tabular-nums;[^"]*">Issue #12 · 2026-12-06<\/p>/,
            'Issue #N header must use system monospace stack with tabular numerals',
        )
        assert.match(
            html,
            /<p style="[^"]*font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;[^"]*font-variant-numeric: tabular-nums;[^"]*">Score 94 · 128 votes<\/p>/,
            'Score and votes metadata must use system monospace stack with tabular numerals',
        )
        assert.match(
            html,
            /<p style="[^"]*font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;[^"]*font-variant-numeric: tabular-nums;[^"]*">Rising 1<\/p>/,
            'Numeric entry index labels must use system monospace stack with tabular numerals',
        )
        assert.match(
            html,
            /<p style="[^"]*font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;[^"]*font-variant-numeric: tabular-nums;[^"]*">Deal 1<\/p>/,
            'Numeric deal index labels must use system monospace stack with tabular numerals',
        )

        const visibleHtmlText = html
            .replace(/<style[\s\S]*?<\/style>/gi, '')
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/<!DOCTYPE[^>]*>/gi, '')
            .replace(/<[^>]+>/g, ' ')
        assert.ok(!visibleHtmlText.includes('!'), 'newsletter HTML copy must not contain exclamation marks')
        assert.ok(!text.includes('!'), 'newsletter plain text must not contain exclamation marks')
    })

    it('renders a space after the middot in the HTML footer matching plain text', async () => {
        const issue = await buildIssueFromContent(
            [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')],
            [entry('D1'), entry('D2'), entry('D3')],
            entry('U1'),
            undefined,
            { number: 12, slug: 'issue-12', subject: 'Weekly 5-3-1', date: '2026-12-06' },
        )
        const html = buildNewsletterHtml(issue)
        const text = buildNewsletterText(issue)

        assert.ok(html.includes('WhyKnot Live · hello@whyknot.live'), 'HTML footer must include space after middot')
        assert.ok(!html.includes('WhyKnot Live ·hello@whyknot.live'), 'HTML footer must not omit space after middot')
        assert.ok(text.includes('WhyKnot Live · hello@whyknot.live'), 'plain text footer must include space after middot')
    })
})

describe('Newsletter unsubscribe token round-trip', () => {
    const secret = 'fixture-newsletter-secret-123'

    it('verifies a token it created', () => {
        const token = createUnsubscribeToken('Reader@Example.com', secret)
        assert.strictEqual(verifyUnsubscribeToken('reader@example.com', token, secret), true)
        assert.strictEqual(verifyUnsubscribeToken('Reader@Example.com', token, secret), true)
    })

    it('rejects tampered tokens and wrong secrets', () => {
        const token = createUnsubscribeToken('reader@example.com', secret)
        assert.strictEqual(verifyUnsubscribeToken('reader@example.com', 'deadbeef'.repeat(8), secret), false)
        assert.strictEqual(verifyUnsubscribeToken('other@example.com', token, secret), false)
        assert.strictEqual(verifyUnsubscribeToken('reader@example.com', token, 'wrong-secret'), false)
    })
})

describe('Newsletter confirm email', () => {
    it('renders the confirm link and escapes the address', async () => {
        const { buildConfirmEmailHtml, buildConfirmEmailText } = await import('../templates/newsletter-confirm')
        const html = buildConfirmEmailHtml({ email: 'reader@example.com', confirmUrl: 'https://www.whyknot.live/newsletter/confirm?token=abc123' })
        assert.ok(html.includes('https://www.whyknot.live/newsletter/confirm?token=abc123'))
        assert.ok(html.includes('reader@example.com'))
        const text = buildConfirmEmailText({ email: 'reader@example.com', confirmUrl: 'https://www.whyknot.live/newsletter/confirm?token=abc123' })
        assert.ok(text.includes('https://www.whyknot.live/newsletter/confirm?token=abc123'))
    })

    it('escapes HTML in the address so a crafted email cannot inject markup', async () => {
        const { buildConfirmEmailHtml } = await import('../templates/newsletter-confirm')
        const html = buildConfirmEmailHtml({ email: '"><script>alert(1)</script>@x.com', confirmUrl: 'https://www.whyknot.live/newsletter/confirm?token=abc123' })
        assert.ok(!html.includes('<script>alert(1)</script>'))
        assert.ok(html.includes('&lt;script&gt;'))
    })
})

describe('sendIssueToSubscribers', () => {
    async function fixtureIssue() {
        return buildIssueFromContent(
            [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')],
            [entry('D1'), entry('D2'), entry('D3')],
            entry('U1'),
            undefined,
            { number: 5, slug: 'issue-5-test', subject: 'Test issue', date: '2026-10-08' },
        )
    }

    it('sends to every recipient with a per-recipient unsubscribe link', async () => {
        const issue = await fixtureIssue()
        const sent: Array<{ to: string; html: string }> = []
        const run = await sendIssueToSubscribers({
            issue,
            recipients: [
                { email: 'a@example.com', unsubscribeToken: 'tok-a' },
                { email: 'b@example.com', unsubscribeToken: 'tok-b' },
            ],
            send: async (to, _subject, html) => {
                sent.push({ to, html })
                return true
            },
            siteBase: 'https://www.whyknot.live',
        })
        assert.strictEqual(run.sent, 2)
        assert.strictEqual(run.failed, 0)
        assert.strictEqual(run.sponsor, false)
        assert.strictEqual(sent.length, 2)
        assert.ok(sent[0].html.includes('/newsletter/unsubscribe?token=tok-a'))
        assert.ok(sent[1].html.includes('/newsletter/unsubscribe?token=tok-b'))
        assert.ok(!sent[0].html.includes('tok-b'))
    })

    it('records a failing recipient without throwing and flags a paid sponsor', async () => {
        const issue = await buildIssueFromContent(
            [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')],
            [entry('D1'), entry('D2'), entry('D3')],
            entry('U1'),
            { name: 'Paid Sponsor', tagline: 'A paid slot', url: 'https://sponsor.example', sponsored: true },
            { number: 5, slug: 'issue-5-test', subject: 'Test issue', date: '2026-10-08' },
        )
        const run = await sendIssueToSubscribers({
            issue,
            recipients: [
                { email: 'a@example.com', unsubscribeToken: 'tok-a' },
                { email: 'b@example.com', unsubscribeToken: 'tok-b' },
            ],
            send: async (to) => {
                if (to === 'b@example.com') throw new Error('provider down')
                return true
            },
        })
        assert.strictEqual(run.sent, 1)
        assert.strictEqual(run.failed, 1)
        assert.strictEqual(run.sponsor, true)
        assert.strictEqual(run.attempts[1].ok, false)
        assert.strictEqual(run.attempts[1].error, 'provider down')
    })

    // 300 subscribers on a 100-a-day free tier is 300 provider calls the endpoint cannot make.
    // A run is bounded to one day's ceiling and reports the rows it left for a later run.
    it('caps one run at the provider day and reports the rows it did not attempt', async () => {
        const issue = await fixtureIssue()
        let calls = 0
        const recipients = Array.from({ length: MAX_NEWSLETTER_SENDS_PER_RUN + 50 }, (_, index) => ({
            email: `sub-${index}@example.com`,
            unsubscribeToken: `tok-${index}`,
        }))
        const run = await sendIssueToSubscribers({
            issue,
            recipients,
            send: async () => {
                calls += 1
                return true
            },
        })
        assert.strictEqual(calls, MAX_NEWSLETTER_SENDS_PER_RUN, 'the provider is called at most the cap')
        assert.strictEqual(run.attempts.length, MAX_NEWSLETTER_SENDS_PER_RUN)
        assert.strictEqual(run.sent, MAX_NEWSLETTER_SENDS_PER_RUN)
        assert.strictEqual(run.skipped, 50, 'the untouched rows are reported, not silently failed')
    })

    it('keeps one archive page size on both sides of the API', () => {
        // frontend/src/lib/newsletter-archive.ts asks for 50; the route default must agree.
        assert.strictEqual(DEFAULT_ISSUES_PAGE, 50)
    })
})

describe('issueArchiveDocument', () => {
    async function builtIssue() {
        return buildIssueFromContent(
            [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')],
            [entry('D1'), entry('D2'), entry('D3')],
            entry('U1'),
            undefined,
            { number: 7, slug: 'issue-7', subject: 'Roundup seven', date: '2026-12-06', intro: 'Hello' }
        )
    }

    it('carries the whole issue so the archive can render it', async () => {
        const doc = issueArchiveDocument(await builtIssue(), { sent: 12, failed: 1 }, new Date('2026-12-06T18:00:00Z'))
        assert.strictEqual(doc.number, 7)
        assert.strictEqual(doc.slug, 'issue-7')
        assert.strictEqual(doc.subject, 'Roundup seven')
        assert.strictEqual(doc.date, '2026-12-06')
        assert.strictEqual(doc.intro, 'Hello')
        assert.strictEqual((doc.rising as unknown[]).length, 5)
        assert.strictEqual((doc.deals as unknown[]).length, 3)
        assert.strictEqual((doc.underdog as { name: string }).name, 'U1')
    })

    it('records the delivery counts and when the row was last written', async () => {
        const at = new Date('2026-12-06T18:00:00Z')
        const doc = issueArchiveDocument(await builtIssue(), { sent: 12, failed: 1 }, at)
        assert.strictEqual(doc.sent, 12)
        assert.strictEqual(doc.failed, 1)
        assert.deepStrictEqual(doc.updatedAt, at)
    })

    // Negative control: the upsert must never mutate the issue it was handed (a retry reuses it).
    it('does not mutate the issue it was given', async () => {
        const issue = await builtIssue()
        const before = JSON.stringify(issue)
        issueArchiveDocument(issue, { sent: 1, failed: 0 }, new Date())
        assert.strictEqual(JSON.stringify(issue), before)
    })
})

describe('sendNewsletterEmail gating', () => {
    it('no-ops without RESEND_API_KEY and never throws', async () => {
        const savedEnable = process.env.ENABLE_EMAIL
        const savedKey = process.env.RESEND_API_KEY
        process.env.ENABLE_EMAIL = '1'
        delete process.env.RESEND_API_KEY
        try {
            const result = await sendNewsletterEmail({
                to: 'reader@example.com',
                subject: 'x',
                html: '<p>x</p>',
                text: 'x',
                tags: [{ name: 'category', value: 'newsletter' }],
            })
            assert.strictEqual(result.ok, false)
            assert.strictEqual(result.reason, 'no_key')
        } finally {
            if (savedEnable === undefined) delete process.env.ENABLE_EMAIL
            else process.env.ENABLE_EMAIL = savedEnable
            if (savedKey === undefined) delete process.env.RESEND_API_KEY
            else process.env.RESEND_API_KEY = savedKey
        }
    })
})

describe('issueArchiveDocument', () => {
    const at = new Date('2026-12-06T18:00:00.000Z')

    async function builtIssue() {
        return buildIssueFromContent(
            [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')],
            [entry('D1'), entry('D2'), entry('D3')],
            entry('U1'),
            { name: 'Sponsor Co', tagline: 't', url: 'https://sponsor.example', sponsored: true },
            { number: 4, slug: 'issue-4', subject: 'The fourth roundup', date: '2026-12-06', intro: 'Short version.' }
        )
    }

    it('carries the issue and the delivery counts', async () => {
        const issue = await builtIssue()
        const doc = issueArchiveDocument(issue, { sent: 12, failed: 1 }, at)
        assert.strictEqual(doc.number, 4)
        assert.strictEqual(doc.slug, 'issue-4')
        assert.strictEqual(doc.subject, 'The fourth roundup')
        assert.strictEqual(doc.date, '2026-12-06')
        assert.strictEqual(doc.intro, 'Short version.')
        assert.strictEqual(doc.sent, 12)
        assert.strictEqual(doc.failed, 1)
        assert.deepStrictEqual(doc.updatedAt, at)
    })

    it('keeps all 5 rising, 3 deals and the underdog', async () => {
        const issue = await builtIssue()
        const doc = issueArchiveDocument(issue, { sent: 0, failed: 0 }, at)
        assert.strictEqual((doc.rising as unknown[]).length, 5)
        assert.strictEqual((doc.deals as unknown[]).length, 3)
        assert.ok(doc.underdog)
        assert.ok(doc.sponsor)
    })

    it('does not mutate the issue it was given', async () => {
        const issue = await builtIssue()
        const before = JSON.stringify(issue)
        issueArchiveDocument(issue, { sent: 3, failed: 0 }, at)
        assert.strictEqual(JSON.stringify(issue), before)
    })
})

// The subscribe page tells the visitor to check an inbox. The route must know whether a mail was
// actually handed to the provider, and say so, or the page is claiming a delivery it never made.
describe('newsletter confirmation email is reported honestly', () => {
    it('returns the disabled result instead of pretending a mail left', async () => {
        const savedEnable = process.env.ENABLE_EMAIL
        const savedKey = process.env.RESEND_API_KEY
        delete process.env.ENABLE_EMAIL
        delete process.env.RESEND_API_KEY
        try {
            const result = await sendConfirmEmailIfEnabled('reader@example.com', 'https://www.whyknot.live/newsletter/confirm?token=x')
            assert.strictEqual(result.ok, false)
            assert.strictEqual(result.reason, 'disabled')
        } finally {
            if (savedEnable === undefined) delete process.env.ENABLE_EMAIL
            else process.env.ENABLE_EMAIL = savedEnable
            if (savedKey === undefined) delete process.env.RESEND_API_KEY
            else process.env.RESEND_API_KEY = savedKey
        }
    })

    // Behaviour, not source text: a provider that never answers must not hold the request open.
    it('gives up on a stalled provider instead of waiting forever', async () => {
        const savedEnable = process.env.ENABLE_EMAIL
        const savedKey = process.env.RESEND_API_KEY
        process.env.ENABLE_EMAIL = '1'
        process.env.RESEND_API_KEY = 'test-key'
        try {
            const result = await sendNewsletterEmail(
                {
                    to: 'reader@example.com',
                    subject: 'Confirm',
                    html: '<p>Confirm</p>',
                    text: 'Confirm',
                    tags: [{ name: 'type', value: 'confirm' }],
                },
                { send: () => new Promise(() => {}), timeoutMs: 10 },
            )
            assert.strictEqual(result.ok, false)
            assert.strictEqual(result.reason, 'error')
            assert.strictEqual(result.error, 'timeout')
        } finally {
            if (savedEnable === undefined) delete process.env.ENABLE_EMAIL
            else process.env.ENABLE_EMAIL = savedEnable
            if (savedKey === undefined) delete process.env.RESEND_API_KEY
            else process.env.RESEND_API_KEY = savedKey
        }
    })
})

function pendingSubscriber(overrides: Partial<NewsletterSubscriberDoc> = {}): NewsletterSubscriberDoc {
    return {
        email: 'reader@example.com',
        status: 'pending',
        source: 'footer',
        confirmToken: 'confirm-token-123',
        unsubscribeToken: 'unsub-token-123',
        consentAt: new Date('2026-12-01T00:00:00Z'),
        ip: '203.0.113.1',
        createdAt: new Date('2026-12-01T00:00:00Z'),
        ...overrides,
    }
}

// A duplicate submit used to be a dead end: 409 with no mail sent, so a subscriber whose first
// confirm mail failed stayed pending forever with no way to ask again.
describe('a pending duplicate resends the confirmation', () => {
    it('sends the confirm link again and reports whether it left', async () => {
        let sentUrl = ''
        const outcome = await resendPendingConfirmation(pendingSubscriber(), async (email, url) => {
            assert.strictEqual(email, 'reader@example.com')
            sentUrl = url
            return { ok: true }
        })
        assert.strictEqual(outcome.resent, true)
        assert.strictEqual(outcome.emailSent, true)
        assert.match(sentUrl, /token=confirm-token-123/)
    })

    it('does not send to a confirmed row', async () => {
        let called = false
        const outcome = await resendPendingConfirmation(pendingSubscriber({ status: 'confirmed' }), async () => {
            called = true
            return { ok: true }
        })
        assert.deepStrictEqual(outcome, { resent: false, emailSent: false })
        assert.strictEqual(called, false)
    })

    it('does not claim a resend for a missing row', async () => {
        const outcome = await resendPendingConfirmation(null, async () => {
            throw new Error('must not send')
        })
        assert.deepStrictEqual(outcome, { resent: false, emailSent: false })
    })
})

describe('reactivateUnsubscribedSubscriber', () => {
    it('resets an unsubscribed record to pending with a new confirm token and sends confirmation', async () => {
        let updatedEmail = ''
        let updatedFields: Record<string, unknown> | null = null
        let sentUrl = ''
        const outcome = await reactivateUnsubscribedSubscriber(
            pendingSubscriber({
                status: 'unsubscribed',
                confirmToken: 'old-token',
                unsubscribedAt: new Date('2026-12-05T00:00:00Z'),
            }),
            { source: 'archive', ip: '198.51.100.7' },
            async (email, setFields) => {
                updatedEmail = email
                updatedFields = setFields
            },
            async (email, url) => {
                assert.strictEqual(email, 'reader@example.com')
                sentUrl = url
                return { ok: true }
            },
            () => 'fresh-confirm-token-999',
        )
        assert.strictEqual(outcome.reactivated, true)
        assert.strictEqual(outcome.emailSent, true)
        assert.strictEqual(outcome.confirmToken, 'fresh-confirm-token-999')
        assert.strictEqual(updatedEmail, 'reader@example.com')
        assert.ok(updatedFields)
        assert.strictEqual((updatedFields as { status: string }).status, 'pending')
        assert.strictEqual((updatedFields as { confirmToken: string }).confirmToken, 'fresh-confirm-token-999')
        assert.strictEqual((updatedFields as { source: string }).source, 'archive')
        assert.match(sentUrl, /\/newsletter\/confirm\?token=fresh-confirm-token-999/)
    })

    it('does not reactivate a confirmed or pending row', async () => {
        let called = false
        const confirmed = await reactivateUnsubscribedSubscriber(
            pendingSubscriber({ status: 'confirmed' }),
            { source: 'footer', ip: '198.51.100.7' },
            async () => {
                called = true
            },
        )
        assert.deepStrictEqual(confirmed, { reactivated: false, emailSent: false })
        const pending = await reactivateUnsubscribedSubscriber(
            pendingSubscriber({ status: 'pending' }),
            { source: 'footer', ip: '198.51.100.7' },
            async () => {
                called = true
            },
        )
        assert.deepStrictEqual(pending, { reactivated: false, emailSent: false })
        assert.strictEqual(called, false)
    })
})

describe('RFC 8058 headers on newsletter sends', () => {
    it('forwards optional headers in sendNewsletterEmail to Resend', async () => {
        const savedEnable = process.env.ENABLE_EMAIL
        const savedKey = process.env.RESEND_API_KEY
        process.env.ENABLE_EMAIL = '1'
        process.env.RESEND_API_KEY = 'test-key'
        let capturedHeaders: Record<string, string> | undefined
        try {
            const result = await sendNewsletterEmail(
                {
                    to: 'reader@example.com',
                    subject: 'Issue #12',
                    html: '<p>Issue</p>',
                    text: 'Issue',
                    tags: [{ name: 'category', value: 'newsletter' }],
                    headers: {
                        'List-Unsubscribe': '<https://api.whyknot.live/api/newsletter/unsubscribe?token=abc>',
                        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
                    },
                },
                {
                    send: async (payload) => {
                        capturedHeaders = payload.headers
                        return { data: { id: 'msg_123' }, error: null }
                    },
                },
            )
            assert.strictEqual(result.ok, true)
            assert.deepStrictEqual(capturedHeaders, {
                'List-Unsubscribe': '<https://api.whyknot.live/api/newsletter/unsubscribe?token=abc>',
                'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
            })
        } finally {
            if (savedEnable === undefined) delete process.env.ENABLE_EMAIL
            else process.env.ENABLE_EMAIL = savedEnable
            if (savedKey === undefined) delete process.env.RESEND_API_KEY
            else process.env.RESEND_API_KEY = savedKey
        }
    })

    it('attaches per-recipient List-Unsubscribe and List-Unsubscribe-Post headers in sendIssueToSubscribers', async () => {
        const issue = await buildIssueFromContent(
            [entry('R1'), entry('R2'), entry('R3'), entry('R4'), entry('R5')],
            [entry('D1'), entry('D2'), entry('D3')],
            entry('U1'),
            undefined,
            { number: 12, slug: 'issue-12', subject: 'Issue twelve', date: '2026-12-06' },
        )
        const captured: Array<{ to: string; headers?: Record<string, string> }> = []
        const run = await sendIssueToSubscribers({
            issue,
            recipients: [
                { email: 'a@example.com', unsubscribeToken: 'tok-a' },
                { email: 'b@example.com', unsubscribeToken: 'tok-b' },
            ],
            send: async (to, _subject, _html, _text, headers) => {
                captured.push({ to, headers })
                return true
            },
            siteBase: 'https://www.whyknot.live',
            apiBase: 'https://api.whyknot.live',
        })
        assert.strictEqual(run.sent, 2)
        assert.deepStrictEqual(captured[0].headers, {
            'List-Unsubscribe': '<https://api.whyknot.live/api/newsletter/unsubscribe?token=tok-a>',
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        })
        assert.deepStrictEqual(captured[1].headers, {
            'List-Unsubscribe': '<https://api.whyknot.live/api/newsletter/unsubscribe?token=tok-b>',
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        })
    })
})

describe('processNewsletterUnsubscribe and POST /newsletter/unsubscribe', () => {
    const secret = 'fixture-newsletter-secret-123'

    it('marks a confirmed subscriber unsubscribed on valid HMAC token', async () => {
        const token = createUnsubscribeToken('reader@example.com', secret)
        let markedToken = ''
        const res = await processNewsletterUnsubscribe(token, {
            secret,
            findByToken: async () => pendingSubscriber({ status: 'confirmed', unsubscribeToken: token }),
            markUnsubscribed: async (t) => {
                markedToken = t
            },
        })
        assert.deepStrictEqual(res, { status: 200, body: { ok: true } })
        assert.strictEqual(markedToken, token)
    })

    it('returns already: true when subscriber is already unsubscribed', async () => {
        const token = createUnsubscribeToken('reader@example.com', secret)
        let called = false
        const res = await processNewsletterUnsubscribe(token, {
            secret,
            findByToken: async () => pendingSubscriber({ status: 'unsubscribed', unsubscribeToken: token }),
            markUnsubscribed: async () => {
                called = true
            },
        })
        assert.deepStrictEqual(res, { status: 200, body: { ok: true, already: true } })
        assert.strictEqual(called, false)
    })

    it('rejects missing, unknown, and forged tokens', async () => {
        const missing = await processNewsletterUnsubscribe('   ', {
            secret,
            findByToken: async () => null,
            markUnsubscribed: async () => {},
        })
        assert.deepStrictEqual(missing, { status: 400, body: { error: 'missing_token' } })

        const unknown = await processNewsletterUnsubscribe('unknown-token', {
            secret,
            findByToken: async () => null,
            markUnsubscribed: async () => {},
        })
        assert.deepStrictEqual(unknown, { status: 404, body: { error: 'invalid_token' } })

        const forged = await processNewsletterUnsubscribe('deadbeef'.repeat(8), {
            secret,
            findByToken: async () => pendingSubscriber({ status: 'confirmed', unsubscribeToken: 'deadbeef'.repeat(8) }),
            markUnsubscribed: async () => {},
        })
        assert.deepStrictEqual(forged, { status: 404, body: { error: 'invalid_token' } })
    })

    it('returns 400 on POST /newsletter/unsubscribe when token is missing in both query and body', async () => {
        const res = await newsletterRouter.request('/newsletter/unsubscribe', {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: 'List-Unsubscribe=One-Click',
        })
        assert.strictEqual(res.status, 400)
        assert.deepStrictEqual(await res.json(), { error: 'missing_token' })
    })
})

// FSA-05c: past the pending resend and reactivation, a duplicate is a 409 —
// and the 409 body names confirmed vs unsubscribed when present. Only those two
// statuses are named; anything else stays unnamed so the form falls back to
// neutral copy.
describe('a duplicate past the resend names its row status (FSA-05c)', () => {
    it('names a confirmed row', () => {
        assert.strictEqual(duplicateSubscribeStatus(pendingSubscriber({ status: 'confirmed' })), 'confirmed')
    })

    it('names an unsubscribed row', () => {
        assert.strictEqual(duplicateSubscribeStatus(pendingSubscriber({ status: 'unsubscribed' })), 'unsubscribed')
    })

    it('withholds the status for a pending row (the resend path owns pending)', () => {
        assert.strictEqual(duplicateSubscribeStatus(pendingSubscriber({ status: 'pending' })), null)
    })

    it('withholds the status when the lookup found nothing', () => {
        assert.strictEqual(duplicateSubscribeStatus(null), null)
    })
})

// FSA-05c follow-on (judge should-fix): pin the actual JSON through the real
// handler over a fake store — the fakeDb pattern from watches/stats, adapted:
// this router reaches mongo via utils/mongo, so the store is swapped there.
function fakeNewsletterCollection(rows: NewsletterSubscriberDoc[], options: { lookupMisses?: boolean } = {}) {
    return {
        insertOne: async (doc: NewsletterSubscriberDoc) => {
            if (rows.some((row) => row.email === doc.email)) {
                const err = new Error('E11000 duplicate key error') as Error & { code: number }
                err.code = 11000
                throw err
            }
            rows.push(doc)
            return { insertedId: 'fake-inserted-id' }
        },
        findOne: async (filter: { email: string }) =>
            options.lookupMisses ? null : rows.find((row) => row.email === filter.email) ?? null,
        updateOne: async (
            filter: { email: string },
            update: { $set?: Partial<NewsletterSubscriberDoc>; $unset?: Record<string, unknown> },
        ) => {
            const target = rows.find((row) => row.email === filter.email)
            if (target) {
                if (update.$set) Object.assign(target, update.$set)
                if (update.$unset) {
                    for (const key of Object.keys(update.$unset)) {
                        delete (target as unknown as Record<string, unknown>)[key]
                    }
                }
            }
            return { matchedCount: target ? 1 : 0, modifiedCount: target ? 1 : 0 }
        },
    }
}

function fakeNewsletterDb(rows: NewsletterSubscriberDoc[], options: { lookupMisses?: boolean } = {}) {
    return { collection: () => fakeNewsletterCollection(rows, options) }
}

let swappedDb: ReturnType<typeof fakeNewsletterDb> = fakeNewsletterDb([])

mock.module('../utils/mongo', () => ({
    connectMongo: async () => ({}),
    getDb: () => swappedDb,
    closeMongo: async () => {},
    checkMongoHealth: async () => true,
}))

// The handler validates env per request and rate-limits in memory when redis is
// off; hand it test env for the call and put the real env back afterwards.
async function postSubscribeThroughRoute(email: string): Promise<{ status: number; body: Record<string, unknown> }> {
    const keys = [
        'MONGODB_URI',
        'MONGODB_DB',
        'ADMIN_PASSWORD_HASH',
        'ADMIN_JWT_SECRET',
        'NEWSLETTER_UNSUB_SECRET',
        'USE_REDIS_RATE_LIMIT',
        'REDIS_URL',
    ] as const
    const saved = new Map(keys.map((key) => [key, process.env[key]]))
    process.env.MONGODB_URI = 'mongodb://127.0.0.1:1/test?serverSelectionTimeoutMS=2000'
    process.env.MONGODB_DB = 'whyknot-test'
    process.env.ADMIN_PASSWORD_HASH = '$2b$12$' + 'a'.repeat(53)
    process.env.ADMIN_JWT_SECRET = 'test-jwt-secret-at-least-32-chars-long'
    process.env.NEWSLETTER_UNSUB_SECRET = 'test-unsub-secret'
    delete process.env.USE_REDIS_RATE_LIMIT
    delete process.env.REDIS_URL
    try {
        const router = (await import('../routes/newsletter')).default
        const res = await router.request('/newsletter/subscribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email, source: 'footer' }),
        })
        return { status: res.status, body: (await res.json()) as Record<string, unknown> }
    } finally {
        for (const key of keys) {
            const value = saved.get(key)
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
    }
}

describe('the subscribe route duplicate handling (FSA-05c + reactivation)', () => {
    it('names a confirmed duplicate in the body the handler sends', async () => {
        swappedDb = fakeNewsletterDb([pendingSubscriber({ status: 'confirmed' })])
        const { status, body } = await postSubscribeThroughRoute('reader@example.com')
        assert.strictEqual(status, 409)
        assert.deepStrictEqual(body, { error: 'already_exists', status: 'confirmed' })
    })

    it('reactivates an unsubscribed duplicate back to pending double opt-in', async () => {
        const rows = [
            pendingSubscriber({
                status: 'unsubscribed',
                confirmToken: 'old-token',
                unsubscribedAt: new Date('2026-12-05T00:00:00Z'),
            }),
        ]
        swappedDb = fakeNewsletterDb(rows)
        const { status, body } = await postSubscribeThroughRoute('reader@example.com')
        assert.strictEqual(status, 200)
        assert.deepStrictEqual(body, { ok: true, pending: true, reactivated: true, emailSent: false })
        assert.strictEqual(rows[0].status, 'pending')
        assert.notStrictEqual(rows[0].confirmToken, 'old-token')
        assert.strictEqual(rows[0].unsubscribedAt, undefined)
    })

    it('leaves a pending duplicate unnamed: bare body, no status field', async () => {
        const pendingNoToken = pendingSubscriber({ status: 'pending' })
        delete pendingNoToken.confirmToken
        swappedDb = fakeNewsletterDb([pendingNoToken])
        const { status, body } = await postSubscribeThroughRoute('reader@example.com')
        assert.strictEqual(status, 409)
        assert.deepStrictEqual(body, { error: 'already_exists' })
    })

    it('leaves a failed lookup unnamed: bare body, no status field', async () => {
        swappedDb = fakeNewsletterDb([pendingSubscriber({ status: 'confirmed' })], { lookupMisses: true })
        const { status, body } = await postSubscribeThroughRoute('reader@example.com')
        assert.strictEqual(status, 409)
        assert.deepStrictEqual(body, { error: 'already_exists' })
    })
})
