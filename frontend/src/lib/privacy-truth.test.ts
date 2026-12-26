import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readSource, stripAstroComments } from './guard-helpers'

// Facts the public pages and release docs must state as they are, 24 Dec 2026.
// Source guards like policy-pages.test.ts: the copy builds fine either way, so
// only reading the page holds the promise to what the code does.

const privacy = stripAstroComments(readSource(import.meta.url, '../pages/privacy-policy.astro')).replace(/\s+/g, ' ')
const cookies = stripAstroComments(readSource(import.meta.url, '../pages/cookie-policy.astro')).replace(/\s+/g, ' ')
const renderYaml = readSource(import.meta.url, '../../../render.yaml')
const deployment = readSource(import.meta.url, '../../../docs/DEPLOYMENT.md')
const roadmapStatus = readSource(import.meta.url, '../../../docs/roadmap/STATUS.md')

describe('privacy page says what the code does', () => {
    it('names watch alerts in the Resend line', () => {
        assert.match(privacy, /<strong>Resend<\/strong> delivers the loop[^<]*watch alerts/i)
    })

    it('states the exact unsubscribe removal promise', () => {
        assert.ok(
            privacy.includes(
                'Unsubscribing deletes your address from that list. We keep only a scrambled mark so the same address is not added again by someone else.',
            ),
            'privacy page must carry the exact removal sentence',
        )
    })

    it('says fonts are served from our own site with no request to Google Fonts', () => {
        assert.match(privacy, /served from our own site/i)
        assert.match(privacy, /no request to Google Fonts/i)
        assert.ok(!/Google Fonts<\/strong> serves the typefaces/.test(privacy), 'Google Fonts must not be listed as receiving data')
    })

    it('says screener reports are kept on our server and removed after three years', () => {
        assert.match(privacy, /screener report[^.]*kept on our server[^.]*removed after three years/i)
        assert.ok(!/A screener result is kept in the browser until you close the tab\./.test(privacy), 'browser-only copy is no longer the whole fact')
    })

    it('does not promise a policy-change email', () => {
        assert.ok(!/emailed to the loop before it takes effect/.test(privacy))
    })

    it('cookie policy carries the same server retention fact', () => {
        assert.match(cookies, /screener report[^.]*kept on our server[^.]*removed after three years/i)
    })
})

describe('config and release docs are true', () => {
    it('render.yaml pins BUN_VERSION 1.4.4', () => {
        assert.match(renderYaml, /key: BUN_VERSION\s*\n\s*value: "1\.4\.4"/)
    })

    it('deployment guide names Bun 1.2.20 and BUN_VERSION=1.4.4', () => {
        assert.match(deployment, /Bun 1\.2\.20/)
        assert.match(deployment, /BUN_VERSION=1\.4\.4/)
    })

    it('lists Cloudflare crawler block, POLICY_UPDATED and release-check as needing Jay\'s yes', () => {
        const needed = "needs Jay's yes, nothing changed at Cloudflare or live"
        assert.strictEqual(deployment.split(needed).length - 1, 3, 'each of the three release items must say it needs Jay\'s yes')
        assert.match(deployment, /Cloudflare's crawler block[^\n]*needs Jay's yes, nothing changed at Cloudflare or live/i)
        assert.match(deployment, /POLICY_UPDATED[^\n]*needs Jay's yes, nothing changed at Cloudflare or live/)
        assert.match(deployment, /release-check[^\n]*needs Jay's yes, nothing changed at Cloudflare or live/)
        assert.ok(!/privacy email to registered/i.test(deployment))
    })

    it('records the open-state pricing promises that must be made true or removed', () => {
        const flat = roadmapStatus.replace(/\s+/g, ' ')
        assert.match(flat, /seats/i)
        assert.match(flat, /\bAPI\b/)
        assert.match(flat, /analytics/i)
        assert.match(flat, /exports/i)
        assert.match(flat, /made true or removed before anyone opens checkout/i)
        assert.match(flat, /checkout stays closed/i)
    })
})
