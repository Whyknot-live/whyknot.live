import { describe, it } from 'node:test'
import assert from 'node:assert'
import { createViewsRouter, type ViewsDb } from '../routes/views'

describe('POST /api/views body limit', () => {
    it('rejects a body over 2 KB before parsing or writing, while a normal view still works', async () => {
        let writes = 0
        const db: ViewsDb = {
            collection: () => ({
                updateOne: async () => {
                    writes += 1
                    return { acknowledged: true }
                },
                find: () => {
                    throw new Error('unexpected read')
                },
            }),
        }
        const router = createViewsRouter({ db: async () => db })
        const oversized = await router.request('/views', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: `/${'x'.repeat(4096)}` }),
        })
        assert.strictEqual(oversized.status, 413)
        assert.strictEqual(writes, 0)

        const accepted = await router.request('/views', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ path: '/launches/quiet-mail' }),
        })
        assert.strictEqual(accepted.status, 200)
        assert.strictEqual(writes, 1)
    })
})
