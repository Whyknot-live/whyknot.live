import { describe, it } from 'node:test'
import assert from 'node:assert'
import { analyzeScreenerHtml, generateScanId } from '../utils/screener'

describe('screener utilities', () => {
    it('generates unique scan IDs with prefix scan_', () => {
        const id1 = generateScanId()
        const id2 = generateScanId()
        assert.ok(id1.startsWith('scan_'))
        assert.ok(id2.startsWith('scan_'))
        assert.notStrictEqual(id1, id2)
        assert.strictEqual(id1.length, 17)
    })

    it('counts tags, estimates DOM nodes, and extracts metadata accurately', () => {
        const repeatedDivs = '<div><span>item</span></div>'.repeat(20)
        const html = [
            '<!DOCTYPE html>',
            '<html lang="en-US">',
            '<head>',
            '<meta charset="utf-8">',
            '<meta name="viewport" content="width=device-width, initial-scale=1">',
            '<title>Example Site</title>',
            '<meta name="description" content="Example description">',
            '<link rel="canonical" href="https://example.com/">',
            '<link rel="stylesheet" href="/a.css">',
            "<LINK REL='stylesheet' href='/b.css'>",
            '<link rel="icon" href="/favicon.ico">',
            '<script type="application/ld+json">{"@type":"WebSite"}</script>',
            '<script src="/app.js"></script>',
            '</head>',
            '<body>',
            '<h1>Main Heading</h1>',
            '<H1 class="sub">Second Heading</H1>',
            '<a href="/one">One</a>',
            '<A href="/two">Two</A>',
            '<img src="/a.png" alt="ok">',
            '<img src="/b.png">',
            repeatedDivs,
            '</body>',
            '</html>'
        ].join('')

        const result = analyzeScreenerHtml(html)

        assert.strictEqual(result.meta.title, 'Example Site')
        assert.strictEqual(result.meta.description, 'Example description')
        assert.strictEqual(result.meta.lang, 'en-US')
        assert.strictEqual(result.meta.charset, 'utf-8')
        assert.strictEqual(result.meta.canonical, 'https://example.com/')
        assert.strictEqual(result.meta.hasJsonLd, true)
        assert.strictEqual(result.hasViewport, true)
        assert.strictEqual(result.hasModernDoctype, true)
        assert.strictEqual(result.scriptsCount, 2)
        assert.strictEqual(result.stylesheetsCount, 2)
        assert.strictEqual(result.imagesCount, 2)
        assert.strictEqual(result.imagesMissingAltCount, 1)
        assert.strictEqual(result.linksCount, 2)
        assert.strictEqual(result.h1Count, 2)
        // 19 fixed open tags + 40 repeated (div + span) = 59 open tags -> floor(59 * 0.85) = 50
        assert.strictEqual(result.domNodesEstimated, 50)
    })

    it('enforces minimum floor of 20 for domNodesEstimated', () => {
        const result = analyzeScreenerHtml('<html><body><p>tiny</p></body></html>')
        assert.strictEqual(result.domNodesEstimated, 20)
    })

    it('handles img alt attribute edge cases identically to original regex', () => {
        const html = [
            '<img src="/1.png" alt="description">',
            "<img src='/2.png' alt='single quoted'>",
            '<img src="/3.png" alt="">',
            '<img src="/4.png" ALT = "spaced">',
            '<img src="/5.png" alt=unquoted>',
            '<img src="/6.png">'
        ].join('')

        const result = analyzeScreenerHtml(html)
        assert.strictEqual(result.imagesCount, 6)
        // unquoted alt=unquoted and missing alt both count as missing
        assert.strictEqual(result.imagesMissingAltCount, 2)
    })

    it('preserves word-boundary behavior for tag names', () => {
        const html = [
            '<script_foo src="/x.js"></script_foo>',
            '<link_bar rel="stylesheet" href="/x.css">',
            '<img_x src="/x.png">',
            '<a_b href="/x">x</a_b>',
            '<h1_extra>heading</h1_extra>',
            '<article>text</article>',
            '<script-custom></script-custom>'
        ].join('')

        const result = analyzeScreenerHtml(html)
        // Only <script-custom> satisfies `<script\b` because `-` is not a word character
        assert.strictEqual(result.scriptsCount, 1)
        assert.strictEqual(result.stylesheetsCount, 0)
        assert.strictEqual(result.imagesCount, 0)
        assert.strictEqual(result.linksCount, 0)
        assert.strictEqual(result.h1Count, 0)
        // All 7 open tags still count toward domNodesEstimated (floor(7 * 0.85) < 20 -> 20)
        assert.strictEqual(result.domNodesEstimated, 20)
    })

    it('skips unclosed tags lacking a closing > for tag counts while counting them toward DOM nodes', () => {
        const padding = '<div></div>'.repeat(30) // 30 open tags
        const unclosedCases = [
            { html: `${padding}<script src="/a.js"`, field: 'scriptsCount' as const },
            { html: `${padding}<link rel="stylesheet" href="/a.css"`, field: 'stylesheetsCount' as const },
            { html: `${padding}<img src="/a.png"`, field: 'imagesCount' as const },
            { html: `${padding}<a href="/a"`, field: 'linksCount' as const },
            { html: `${padding}<h1 class="title"`, field: 'h1Count' as const }
        ]

        for (const testCase of unclosedCases) {
            const result = analyzeScreenerHtml(testCase.html)
            assert.strictEqual(result[testCase.field], 0, `expected ${testCase.field} to be 0 for unclosed tag`)
            // 31 open tags -> floor(31 * 0.85) = 26
            assert.strictEqual(result.domNodesEstimated, 26)
        }
    })

    it('checks doctype case-insensitively at the start of the document', () => {
        assert.strictEqual(analyzeScreenerHtml('<!DOCTYPE html><html></html>').hasModernDoctype, true)
        assert.strictEqual(analyzeScreenerHtml('<!doctype html><html></html>').hasModernDoctype, true)
        assert.strictEqual(analyzeScreenerHtml('<!DoCtYpE hTmL><html></html>').hasModernDoctype, true)
        assert.strictEqual(analyzeScreenerHtml('  <!doctype html><html></html>').hasModernDoctype, false)
        assert.strictEqual(analyzeScreenerHtml('<html></html>').hasModernDoctype, false)
    })

    it('detects viewport and JSON-LD flags accurately', () => {
        assert.strictEqual(analyzeScreenerHtml('<html><head></head></html>').hasViewport, false)
        assert.strictEqual(analyzeScreenerHtml('<html><head></head></html>').meta.hasJsonLd, false)

        const withSingleQuotes =
            "<head><META NAME='viewport' content='width=device-width'><SCRIPT type='application/ld+json'>{}</SCRIPT></head>"
        const res = analyzeScreenerHtml(withSingleQuotes)
        assert.strictEqual(res.hasViewport, true)
        assert.strictEqual(res.meta.hasJsonLd, true)
    })

    it('enforces techStack precedence rules (Next.js > React, Nuxt > Vue.js) and overlapping signatures', () => {
        // Next.js overrides standalone React and emits Next.js (98) + React (98)
        const nextRes = analyzeScreenerHtml('<div id="__NEXT" data-reactroot><script src="/_next/static/a.js"></script></div>')
        assert.deepStrictEqual(nextRes.techStack, [
            { name: 'Next.js', category: 'framework', confidence: 98 },
            { name: 'React', category: 'library', confidence: 98 }
        ])

        // Standalone React via data-reactroot and via react
        const reactRootRes = analyzeScreenerHtml('<div data-reactroot></div>')
        assert.deepStrictEqual(reactRootRes.techStack, [
            { name: 'React', category: 'library', confidence: 90 }
        ])
        const reactOnlyRes = analyzeScreenerHtml('<script src="/react.production.min.js"></script>')
        assert.deepStrictEqual(reactOnlyRes.techStack, [
            { name: 'React', category: 'library', confidence: 90 }
        ])

        // Nuxt overrides standalone Vue.js and emits Nuxt (98) + Vue.js (98)
        const nuxtRes = analyzeScreenerHtml('<div id="__nuxt" data-v-123><script src="/_nuxt/app.js"></script></div>')
        assert.deepStrictEqual(nuxtRes.techStack, [
            { name: 'Nuxt', category: 'framework', confidence: 98 },
            { name: 'Vue.js', category: 'framework', confidence: 98 }
        ])

        // Standalone Vue.js
        const vueRes = analyzeScreenerHtml('<div data-v-abc></div>')
        assert.deepStrictEqual(vueRes.techStack, [
            { name: 'Vue.js', category: 'framework', confidence: 92 }
        ])

        // Overlapping substrings: __svelte / svelte and __remix / remix
        const overlapRes = analyzeScreenerHtml('<script>window.__SVELTE = 1; window.__REMIX = 2;</script>')
        assert.deepStrictEqual(overlapRes.techStack, [
            { name: 'Svelte', category: 'framework', confidence: 95 },
            { name: 'Remix', category: 'framework', confidence: 95 }
        ])
    })

    it('preserves exact techStack ordering across HTML signatures and response headers', () => {
        const html = [
            '<astro-island></astro-island>',
            '<link href="/wp-content/style.css">',
            '<div class="flex items-center"></div>',
            '<script src="https://plausible.io/js/script.js"></script>'
        ].join('')
        const headers = new Headers({
            server: 'cloudflare',
            'x-vercel-id': 'iad1::12345'
        })

        const first = analyzeScreenerHtml(html, headers)
        const second = analyzeScreenerHtml(html, headers)

        const expected = [
            { name: 'Astro', category: 'framework', confidence: 99 },
            { name: 'WordPress', category: 'cms', confidence: 99 },
            { name: 'Tailwind CSS', category: 'styling', confidence: 90 },
            { name: 'Cloudflare', category: 'cdn', confidence: 100 },
            { name: 'Vercel', category: 'hosting', confidence: 100 },
            { name: 'Plausible Analytics', category: 'analytics', confidence: 98 }
        ]

        assert.deepStrictEqual(first.techStack, expected)
        // Second call confirms global regex lastIndex is reset cleanly between scans
        assert.deepStrictEqual(second.techStack, expected)
    })
})
