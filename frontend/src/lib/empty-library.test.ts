import { describe, it } from 'bun:test'
import assert from 'node:assert'
import { loadSiteRows } from './site-merge'

const down = (async () => { throw new Error('offline') }) as unknown as typeof fetch
const answers = (async () => new Response(JSON.stringify({ sites: [], received: 0 }), { status: 200 })) as unknown as typeof fetch
const quiet = () => {}
// The reader remembers each address, so every case asks a new one.
const base = (name: string) => `https://${name}.example.test`

describe('a store that is down cannot empty the live library', () => {
    it('stops a production build when nothing is checked in', async () => {
        await assert.rejects(loadSiteRows(base('live'), true, down, quiet, true), /production build stopped/)
    })
    it('goes on when the editor has sites checked in, in development, or without a store', async () => {
        assert.strictEqual(await loadSiteRows(base('checked-in'), false, down, quiet, true), null)
        assert.strictEqual(await loadSiteRows(base('development'), true, down, quiet, false), null)
        assert.strictEqual(await loadSiteRows('', true, down, quiet, true), null)
    })
    it('believes a store that answers with no sites', async () => {
        assert.deepStrictEqual(await loadSiteRows(base('empty'), true, answers, quiet, true), [])
    })
})
