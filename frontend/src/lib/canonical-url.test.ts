import { describe, it } from 'node:test'
import assert from 'node:assert'
import { normalizeCanonicalUrl } from './canonical-url'

const SITE = 'https://www.whyknot.live'

describe('normalizeCanonicalUrl', () => {
    it('preserves a trailing slash for the root URL', () => {
        assert.strictEqual(normalizeCanonicalUrl('/', SITE), 'https://www.whyknot.live/')
        assert.strictEqual(normalizeCanonicalUrl('', SITE), 'https://www.whyknot.live/')
        assert.strictEqual(normalizeCanonicalUrl('https://www.whyknot.live', SITE), 'https://www.whyknot.live/')
        assert.strictEqual(normalizeCanonicalUrl('https://www.whyknot.live/', SITE), 'https://www.whyknot.live/')
    })

    it('strips trailing slashes from non-root paths', () => {
        assert.strictEqual(normalizeCanonicalUrl('/discover/', SITE), 'https://www.whyknot.live/discover')
        assert.strictEqual(normalizeCanonicalUrl('/discover', SITE), 'https://www.whyknot.live/discover')
        assert.strictEqual(normalizeCanonicalUrl('/sites/linear/', SITE), 'https://www.whyknot.live/sites/linear')
        assert.strictEqual(
            normalizeCanonicalUrl('/launches/winners/2026-W49/', SITE),
            'https://www.whyknot.live/launches/winners/2026-W49',
        )
    })

    it('collapses multiple trailing slashes on non-root and root paths', () => {
        assert.strictEqual(normalizeCanonicalUrl('/discover///', SITE), 'https://www.whyknot.live/discover')
        assert.strictEqual(normalizeCanonicalUrl('https://www.whyknot.live///', SITE), 'https://www.whyknot.live/')
    })

    it('normalizes explicit absolute and relative canonical overrides', () => {
        assert.strictEqual(
            normalizeCanonicalUrl('https://www.whyknot.live/newsletter/', SITE),
            'https://www.whyknot.live/newsletter',
        )
        assert.strictEqual(
            normalizeCanonicalUrl('https://www.whyknot.live/newsletter/issue-1/', SITE),
            'https://www.whyknot.live/newsletter/issue-1',
        )
        assert.strictEqual(
            normalizeCanonicalUrl('/discover/', 'https://www.whyknot.live/'),
            'https://www.whyknot.live/discover',
        )
    })
})
