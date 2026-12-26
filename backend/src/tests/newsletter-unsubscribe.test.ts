import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { retryNewsletterUnsubscribe, type RetryNewsletterUnsubscribeDb } from '../routes/newsletter'

describe('newsletter unsubscribe retries', () => {
    it('deletes the subscriber row left behind after its suppression mark was saved', async () => {
        const marks: Array<Record<string, unknown>> = [{ emailHash: 'signed-token' }]
        let remaining: Record<string, unknown> | null = {
            email: 'reader@example.com',
            unsubscribeToken: 'signed-token',
        }
        const db: RetryNewsletterUnsubscribeDb = {
            collection: (name: string) => ({
                findOne: async (filter: Record<string, unknown>) => {
                    if (name === 'newsletter_unsubscribes') {
                        return marks.find((row) => row.emailHash === filter.emailHash) ?? null
                    }
                    return remaining?.unsubscribeToken === filter.unsubscribeToken ? remaining : null
                },
                deleteOne: async (filter: Record<string, unknown>) => {
                    if (name === 'newsletter_subscribers' && remaining?.unsubscribeToken === filter.unsubscribeToken) {
                        remaining = null
                        return { deletedCount: 1 }
                    }
                    return { deletedCount: 0 }
                },
            }),
        }
        assert.equal(await retryNewsletterUnsubscribe(db, 'signed-token'), true)
        assert.equal(remaining, null)
        assert.equal(marks.length, 1, 'the suppression mark stays')
        assert.equal(await retryNewsletterUnsubscribe(db, 'signed-token'), true)
        assert.equal(remaining, null)
    })
})
