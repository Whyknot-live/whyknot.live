/**
 * The page-view figure on /stats.
 *
 * Jay's pick, 5 Dec 2026: the site's traffic is a **public total on `/stats`**, and nothing per
 * launch. These tests read the page source rather than rendering it, the way the other page
 * guards in this folder do: the failure they catch is a page that quietly stops reading the
 * number the API publishes, or one that starts showing traffic beside a launch.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'

const page = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

describe('the /stats page', () => {
    const src = page('../pages/stats.astro')

    it('renders the page-view total the API now publishes', () => {
        assert.match(src, /data-stat="views"/)
        assert.match(src, /Page views/)
        // It must be read from the payload, not written into the markup.
        assert.match(src, /'views'/)
        assert.doesNotMatch(src, /data-stat="views">\d/)
    })

    it('says what the number counts, in the same words the backend means', () => {
        assert.match(src, /our own counter/)
        assert.match(src, /No cookies/)
    })

    it('counts the view total when deciding whether the whole page is empty', () => {
        assert.match(src, /stats\.views === 0/)
    })
})

describe('nothing shows traffic per launch', () => {
    it('the launch page does not print a view count', () => {
        const launch = page('../pages/launches/[slug].astro')
        assert.doesNotMatch(launch, /data-stat="views"/)
        assert.doesNotMatch(launch, /page ?views?/i)
    })
})
