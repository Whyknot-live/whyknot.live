import { describe, it } from 'bun:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { fetchListing } from './launch-status'

const source = readFileSync(new URL('../pages/launch-status/index.astro', import.meta.url), 'utf8')

describe('changes-requested launch status', () => {
    it('shows the editor note and edit link, with a no-JavaScript contact route', async () => {
        const outcome = await fetchListing('acme-notes', {
            apiBase: 'https://api.example.test',
            makerSession: 'maker-key',
            fetchImpl: (async () => new Response(JSON.stringify({
                slug: 'acme-notes',
                status: 'changes_requested',
                reviewReason: 'Use a real product name'
            }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
        })
        assert.strictEqual(outcome.state, 'ok')
        if (outcome.state !== 'ok') return
        assert.match(outcome.copy.body, /Reviewer note: Use a real product name/)
        assert.match(source, /status\.textContent = copy\.body/)
        assert.match(source, /id="listing-edit" href="\/edit\/"/)
        assert.match(source, /editLink\.setAttribute\('href', `\/edit\/\?slug=\$\{encodeURIComponent\(slug\)\}`\)/)
        assert.match(
            source,
            /<noscript>[\s\S]*This page needs JavaScript\. <a href="\/contact\/">Contact us<\/a>\.<\/p><\/noscript>/
        )
    })
})
