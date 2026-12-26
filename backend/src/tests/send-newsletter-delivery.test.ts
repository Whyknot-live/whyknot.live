import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    MAX_NEWSLETTER_SENDS_PER_RUN,
    buildIssueFromContent,
    issueArchiveDocument,
    sendIssueToSubscribers,
} from '../jobs/send-newsletter'

async function deliveryHarness(recipientCount: number) {
    const entry = (name: string) => ({
        name,
        tagline: 'A newsletter test entry.',
        url: `https://${name.toLowerCase()}.example`,
    })
    const issue = await buildIssueFromContent(
        Array.from({ length: 5 }, (_, index) => entry(`rising${index}`)),
        Array.from({ length: 3 }, (_, index) => entry(`deal${index}`)),
        entry('underdog'),
        undefined,
        { number: 1, slug: 'issue-test', date: '2026-12-06' },
    )
    const recipients = Array.from({ length: recipientCount }, (_, index) => ({
        email: `reader${String(index + 1).padStart(3, '0')}@example.com`,
        unsubscribeToken: `token-${index + 1}`,
    }))
    const records = new Map<string, 'sending' | 'sent' | 'failed'>()
    const providerCalls: string[] = []

    const run = (failures = new Set<string>()) => sendIssueToSubscribers({
        issue,
        recipients,
        alreadySent: new Set(
            [...records].filter(([, status]) => status === 'sent').map(([email]) => email),
        ),
        claimRecipient: async (email) => {
            const status = records.get(email)
            if (status === 'sent' || status === 'sending') return false
            records.set(email, 'sending')
            return true
        },
        send: async (email) => {
            assert.strictEqual(records.get(email), 'sending', 'the record precedes the provider call')
            providerCalls.push(email)
            return !failures.has(email)
        },
        recordAttempt: async (attempt) => {
            records.set(attempt.email, attempt.ok ? 'sent' : 'failed')
        },
        apiBase: 'https://api.whyknot.live',
    })

    return { issue, recipients, records, providerCalls, run }
}

describe('newsletter delivery records', () => {
    it('advances past sent readers, retries failures, and shares a concurrent recipient only once', async () => {
        const h = await deliveryHarness(MAX_NEWSLETTER_SENDS_PER_RUN + 1)
        const retryAddress = h.recipients[0].email
        const first = await h.run(new Set([retryAddress]))
        assert.strictEqual(first.sent, 99)
        assert.strictEqual(first.failed, 1)
        assert.strictEqual(first.skipped, 1)
        assert.strictEqual(h.providerCalls.length, 100)

        const second = await h.run()
        assert.deepStrictEqual(
            second.attempts.map((attempt) => attempt.email).sort(),
            [retryAddress, h.recipients[100].email].sort(),
        )
        assert.strictEqual(second.sent, 2)
        assert.strictEqual(second.failed, 0)
        assert.strictEqual(h.providerCalls.filter((email) => email === retryAddress).length, 2)
        assert.strictEqual(new Set(h.providerCalls).size, 101)

        const racing = await deliveryHarness(1)
        const [left, right] = await Promise.all([racing.run(), racing.run()])
        assert.strictEqual(left.sent + right.sent, 1)
        assert.strictEqual(racing.providerCalls.length, 1, 'two runs cannot mail the claimed address twice')
    })

    it('does not produce an archive document when every delivery failed', async () => {
        const h = await deliveryHarness(1)
        const at = new Date('2026-12-06T12:00:00.000Z')
        assert.strictEqual(issueArchiveDocument(h.issue, { sent: 0, failed: 100 }, at), null)
        assert.ok(issueArchiveDocument(h.issue, { sent: 1, failed: 99 }, at))
    })
})
