import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    buildEditorsPickBadgeHtml,
    buildRankBadgeHtml,
    buildScoreBadgeHtml,
    buildVerifiedBadgeHtml,
    embedProfileUrl,
    resolveBadgeSelection,
    type BadgeCatalog,
} from './embed-badges'

describe('embedProfileUrl', () => {
    it('bakes UTM params into the profile link', () => {
        assert.strictEqual(
            embedProfileUrl('sites', 'arcade-atlas'),
            'https://www.whyknot.live/sites/arcade-atlas?utm_source=embed&utm_medium=badge&utm_campaign=whyknot-badges',
        )
    })
})

describe('score badge snippet', () => {
    const input = { slug: 'arcade-atlas', name: 'Arcade Atlas', score: 96 }

    it('contains the score, the site link and UTM', () => {
        const html = buildScoreBadgeHtml(input)
        assert.ok(html.includes('>96</span>'))
        assert.ok(html.includes(embedProfileUrl('sites', 'arcade-atlas').replace(/&/g, '&amp;')))
        assert.ok(html.includes('target="_blank"'))
        assert.ok(html.includes('rel="noopener noreferrer"'))
    })

    it('auto theme ships a prefers-color-scheme override; light theme does not', () => {
        const auto = buildScoreBadgeHtml(input, { theme: 'auto' })
        assert.ok(auto.includes('@media (prefers-color-scheme:dark)'))
        const light = buildScoreBadgeHtml(input, { theme: 'light' })
        assert.ok(!light.includes('prefers-color-scheme'))
        const dark = buildScoreBadgeHtml(input, { theme: 'dark' })
        assert.ok(!dark.includes('prefers-color-scheme'))
        assert.ok(dark.includes('#163330'))
    })

    it('sizes change the box metrics', () => {
        const sm = buildScoreBadgeHtml(input, { size: 'sm' })
        const lg = buildScoreBadgeHtml(input, { size: 'lg' })
        assert.ok(sm.includes('font-size:10px'))
        assert.ok(lg.includes('font-size:14px'))
        assert.notStrictEqual(sm, lg)
    })

    it('never contains a script — zero-JS by contract', () => {
        assert.ok(!buildScoreBadgeHtml(input).includes('<script'))
        assert.ok(!buildVerifiedBadgeHtml({ slug: 'arcade-atlas', name: 'Arcade Atlas' }).includes('<script'))
    })
})

describe('verified badge snippet', () => {
    it('renders a checkmark and the verified label', () => {
        const html = buildVerifiedBadgeHtml({ slug: 'arcade-atlas', name: 'Arcade Atlas' })
        assert.ok(html.includes('polyline'))
        assert.ok(html.includes('Verified on WhyKnot'))
    })
})

describe('editor\'s pick badge snippet', () => {
    const base = { slug: 'nova-pad', name: 'Nova Pad', rank: 4 }

    it('renders only for launches that carry the badge', () => {
        assert.ok(buildEditorsPickBadgeHtml({ ...base, badge: "Editor's Pick" }).includes("Editor's Pick"))
        assert.strictEqual(buildEditorsPickBadgeHtml({ ...base, badge: 'Screened' }), '')
        assert.strictEqual(buildEditorsPickBadgeHtml(base), '')
    })
})

describe('rank badge snippet', () => {
    it('renders the rank and the launch link', () => {
        const html = buildRankBadgeHtml({ slug: 'nova-pad', name: 'Nova Pad', rank: 4 })
        assert.ok(html.includes('#4'))
        assert.ok(html.includes(embedProfileUrl('launches', 'nova-pad').replace(/&/g, '&amp;')))
    })
})

describe('resolveBadgeSelection', () => {
    const catalog: BadgeCatalog = {
        sites: [
            { slug: 'arcade-atlas', name: 'Arcade Atlas', score: 96, verified: false },
            { slug: 'verified-studio', name: 'Verified Studio', score: 92, verified: true },
        ],
        launches: [
            { slug: 'nova-pad', name: 'Nova Pad', rank: 1, badge: "Editor's Pick" },
            { slug: 'plain-launch', name: 'Plain Launch', rank: 5 },
        ],
    }

    it('resolves a matching site slug and emits valid slug snippets without undefined', () => {
        const state = resolveBadgeSelection(catalog, '?slug=arcade-atlas')
        assert.strictEqual(state.usingExample, false)
        assert.strictEqual(state.contextName, 'Arcade Atlas')
        assert.strictEqual(state.missingSiteSlug, undefined)
        assert.deepStrictEqual(state.cards.map((c) => c.id), ['score'])
        const snippet = state.cards[0].snippets['auto-md']
        assert.ok(snippet.includes('wk-embed-score-arcade-atlas'))
        assert.ok(snippet.includes('/sites/arcade-atlas?'))
        assert.ok(!snippet.includes('undefined'))
    })

    it('includes the verified badge card for verified sites', () => {
        const state = resolveBadgeSelection(catalog, '?slug=verified-studio')
        assert.strictEqual(state.usingExample, false)
        assert.deepStrictEqual(state.cards.map((c) => c.id), ['score', 'verified'])
        assert.ok(state.cards[1].snippets['auto-md'].includes('wk-embed-verified-verified-studio'))
    })

    it('resolves a matching launch slug with and without Editor\'s Pick', () => {
        const pick = resolveBadgeSelection(catalog, '?launch=nova-pad')
        assert.strictEqual(pick.usingExample, false)
        assert.strictEqual(pick.contextName, 'Nova Pad')
        assert.deepStrictEqual(pick.cards.map((c) => c.id), ['editors-pick', 'rank'])
        assert.ok(pick.cards[0].snippets['auto-md'].includes('/launches/nova-pad?'))
        assert.ok(pick.cards[1].snippets['auto-md'].includes('#1'))

        const plain = resolveBadgeSelection(catalog, '?launch=plain-launch')
        assert.strictEqual(plain.usingExample, false)
        assert.deepStrictEqual(plain.cards.map((c) => c.id), ['rank'])
    })

    it('flags missing slugs and falls back to the example gallery with valid slugs', () => {
        const state = resolveBadgeSelection(catalog, '?slug=does-not-exist&launch=missing-launch')
        assert.strictEqual(state.usingExample, true)
        assert.strictEqual(state.missingSiteSlug, 'does-not-exist')
        assert.strictEqual(state.missingLaunchSlug, 'missing-launch')
        assert.deepStrictEqual(state.cards.map((c) => c.id), ['score', 'editors-pick', 'rank'])
        for (const card of state.cards) {
            assert.ok(!card.snippets['auto-md'].includes('undefined'))
        }
    })

    it('falls back cleanly to example cards when no query params are provided', () => {
        const state = resolveBadgeSelection(catalog, '')
        assert.strictEqual(state.usingExample, true)
        assert.strictEqual(state.missingSiteSlug, undefined)
        assert.strictEqual(state.missingLaunchSlug, undefined)
        assert.ok(state.cards.length >= 2)
        assert.ok(state.cards[0].snippets['auto-md'].includes('arcade-atlas'))
    })
})
