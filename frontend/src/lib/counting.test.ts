import { describe, it } from 'node:test'
import assert from 'node:assert'
import { countingOn } from './counting'
import { readSource } from './guard-helpers'

const read = (path: string) => readSource(import.meta.url, path)

describe('counting switched off and on', () => {
    it('is on only with a key', () => {
        assert.strictEqual(countingOn({ PUBLIC_POSTHOG_KEY: 'phc_x' }), true)
        for (const env of [undefined, {}, { PUBLIC_POSTHOG_KEY: '' }, { PUBLIC_POSTHOG_KEY: '  ' }])
            assert.strictEqual(countingOn(env), false)
    })

    it('shows the notice, the Google question and the counting words only when on', () => {
        const banner = read('../components/CookieConsent.astro')
        assert.match(banner, /part === 'notice' \? counting && \(/)
        assert.match(banner, /\{counting && <button [^>]*data-google-toggle/)
        assert.match(banner, /resumeGoogle\(countingOn\(import\.meta\.env\) \? storage : null\)/)
        for (const page of ['../pages/privacy-policy.astro', '../pages/cookie-policy.astro'])
            assert.match(read(page), /not switched on/, page)
    })
})
