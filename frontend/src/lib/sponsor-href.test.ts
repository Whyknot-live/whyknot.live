import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { safeSponsorHref } from './sponsor-href'

describe('the address behind a sponsored link', () => {
    it('keeps web addresses and paths on this site', () => {
        for (const url of ['https://example.com/a?b=1#c', 'http://example.com', 'HTTPS://example.com', '/sponsor']) {
            assert.strictEqual(safeSponsorHref(url), url)
        }
    })

    it('drops everything else', () => {
        for (const url of ['javascript:alert(1)', ' JavaScript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'ftp://example.com', '//evil.example', '/\\evil.example', '/\t/evil.example', 'not a url', '', undefined]) {
            assert.strictEqual(safeSponsorHref(url), null, String(url))
        }
    })

    it('is what BoostSlot uses for both of its links', () => {
        const source = readFileSync(new URL('../components/BoostSlot.astro', import.meta.url), 'utf8')
        assert.match(source, /safeSponsorHref\(href\)/)
        assert.match(source, /safeSponsorHref\(campaign\.url\)/)
    })
})
