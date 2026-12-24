import { existsSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readSource } from './guard-helpers'

// Fonts must be served from our own site, not from Google. The rendered
// proof is the built page: `bun run build` writes dist/index.html, and
// this test reads it. Run the build before running the tests.
const builtIndex = new URL('../../dist/index.html', import.meta.url)
const fontsCssUrl = new URL('../styles/fonts.css', import.meta.url)
const publicFontsUrl = new URL('../../public/fonts/', import.meta.url)

describe('self-hosted fonts', () => {
    it('built page loads no Google-hosted fonts', () => {
        assert.equal(existsSync(builtIndex), true, 'dist/index.html missing - run `bun run build` first')
        const html = readFileSync(builtIndex, 'utf8')
        assert.equal(html.includes('fonts.googleapis.com'), false, 'built page still references fonts.googleapis.com')
        assert.equal(html.includes('fonts.gstatic.com'), false, 'built page still references fonts.gstatic.com')
    })

    it('Head.astro links no Google-hosted fonts', () => {
        const head = readSource(import.meta.url, '../components/Head.astro')
        assert.equal(head.includes('fonts.googleapis.com'), false, 'Head.astro still references fonts.googleapis.com')
        assert.equal(head.includes('fonts.gstatic.com'), false, 'Head.astro still references fonts.gstatic.com')
    })

    it('fonts.css url() targets exist in public/fonts', () => {
        assert.equal(existsSync(fontsCssUrl), true, 'src/styles/fonts.css missing')
        const css = readFileSync(fontsCssUrl, 'utf8')
        const urls = [...css.matchAll(/url\((['"]?)([^'")]+)\1\)/g)].map((m) => m[2])
        assert.ok(urls.length > 0, 'fonts.css declares no font files')
        for (const url of urls) {
            assert.ok(url.startsWith('/fonts/'), `url() must stay inside /fonts/, got ${url}`)
            const file = new URL(`../../public${url}`, import.meta.url)
            assert.equal(existsSync(file), true, `fonts.css references missing file ${url}`)
        }
    })

    it('every @font-face uses font-display swap and a unicode-range', () => {
        const css = readFileSync(fontsCssUrl, 'utf8')
        const blocks = css.match(/@font-face\s*{[^}]*}/g) ?? []
        assert.ok(blocks.length > 0, 'fonts.css declares no @font-face rules')
        for (const block of blocks) {
            assert.ok(/font-display:\s*swap/.test(block), '@font-face without font-display: swap')
            assert.ok(/unicode-range:/.test(block), '@font-face without unicode-range')
        }
    })
})
