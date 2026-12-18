import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { extractBlock, readSource } from './guard-helpers'
import { extractScreenerHtmlData, generateScanId } from '../utils/screener'

describe('screener utilities', () => {
    // M2 (T-080 review): a report link is public-by-link and now permanent, so the
    // id minted for a NEW scan must carry at least 128 bits from a CSPRNG. Old
    // 12-char ids already stored must still resolve on GET (back-compat read);
    // nothing here may validate the id format on the read path.
    it('generates unique scan IDs with prefix scan_ and 128-bit CSPRNG suffix', () => {
        const id1 = generateScanId()
        const id2 = generateScanId()
        assert.ok(id1.startsWith('scan_'))
        assert.ok(id2.startsWith('scan_'))
        assert.notStrictEqual(id1, id2)
        assert.strictEqual(id1.length, 5 + 32, 'scan_ + 32 hex chars (16 bytes = 128 bits)')
        assert.match(id1, /^scan_[0-9a-f]{32}$/)
        assert.match(id2, /^scan_[0-9a-f]{32}$/)
    })

    it('never mints colliding ids across a run', () => {
        const seen = new Set<string>()
        for (let i = 0; i < 200; i++) seen.add(generateScanId())
        assert.strictEqual(seen.size, 200)
    })

    const usesCsprngScanId = (source: string): boolean => {
        const region = extractBlock(source, 'export function generateScanId')
        if (!region) return false
        return region.includes('randomBytes') && !region.includes('Math.random')
    }

    it('mints ids from node:crypto randomBytes, never Math.random', () => {
        const source = readSource(import.meta.url, '../utils/screener.ts')
        assert.strictEqual(usesCsprngScanId(source), true, 'generateScanId must use randomBytes and never Math.random')
    })

    it('negative control: Math.random or commented-out randomBytes fails the CSPRNG guard', () => {
        assert.strictEqual(
            usesCsprngScanId('export function generateScanId() { return "scan_" + Math.random().toString(16) }'),
            false,
        )
        assert.strictEqual(
            usesCsprngScanId('export function generateScanId() { /* randomBytes */ return "scan_fixed" }'),
            false,
        )
    })
})

describe('extractScreenerHtmlData', () => {
    it('extracts metadata, links, and counts from valid HTML with double quotes', () => {
        const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>WhyKnot Screener Test</title>
    <meta name="description" content="A fast technical website screener.">
    <link rel="canonical" href="https://example.com/page">
    <link rel="stylesheet" href="/app.css">
    <link rel="stylesheet" href="/theme.css">
    <meta property="og:title" content="OG Title">
    <meta property="og:description" content="OG Description">
    <meta property="og:image" content="https://example.com/og.png">
    <meta name="twitter:card" content="summary_large_image">
    <script type="application/ld+json">{"@context":"https://schema.org"}</script>
    <script src="/bundle.js"></script>
  </head>
  <body>
    <h1>Hello</h1>
    <img src="/a.png" alt="Logo">
    <img src="/b.png" alt="">
    <img src="/c.png">
    <a href="/about">About</a>
    <a href="/contact">Contact</a>
  </body>
</html>`
        const data = extractScreenerHtmlData(html)
        assert.strictEqual(data.title, 'WhyKnot Screener Test')
        assert.strictEqual(data.description, 'A fast technical website screener.')
        assert.strictEqual(data.lang, 'en')
        assert.strictEqual(data.charset, 'utf-8')
        assert.strictEqual(data.canonical, 'https://example.com/page')
        assert.strictEqual(data.ogTitle, 'OG Title')
        assert.strictEqual(data.ogDescription, 'OG Description')
        assert.strictEqual(data.ogImage, 'https://example.com/og.png')
        assert.strictEqual(data.twitterCard, 'summary_large_image')
        assert.strictEqual(data.hasJsonLd, true)
        assert.strictEqual(data.hasViewport, true)
        assert.strictEqual(data.scripts, 2)
        assert.strictEqual(data.stylesheets, 2)
        assert.strictEqual(data.imagesCount, 3)
        assert.strictEqual(data.imagesMissingAltCount, 1)
        assert.strictEqual(data.linksCount, 2)
        assert.strictEqual(data.h1Count, 1)
    })

    it('supports reversed attribute order, single quotes, extra attributes, and case-insensitivity', () => {
        const html = `<HTML DATA-THEME="dark" LANG='fr-FR'>
  <HEAD>
    <TITLE>  Reversed Attrs  </TITLE>
    <META CONTENT='Reversed description' DATA-X="1" NAME='DESCRIPTION' />
    <META CONTENT='OG Reversed' PROPERTY='OG:TITLE'>
    <META CONTENT='OG Desc Reversed' PROPERTY='og:description'>
    <META CONTENT='https://example.com/img.jpg' PROPERTY='og:image'>
    <META CONTENT='summary' NAME='TWITTER:CARD'>
    <META NAME='VIEWPORT' CONTENT='width=device-width'>
    <META CHARSET='UTF-8'>
    <LINK HREF='https://example.com/rev' DATA-CANON="1" REL='CANONICAL'>
    <LINK HREF='/main.css' REL='STYLESHEET'>
    <SCRIPT DEFER TYPE='APPLICATION/LD+JSON'>{}</SCRIPT>
  </HEAD>
</HTML>`
        const data = extractScreenerHtmlData(html)
        assert.strictEqual(data.title, 'Reversed Attrs')
        assert.strictEqual(data.description, 'Reversed description')
        assert.strictEqual(data.lang, 'fr-FR')
        assert.strictEqual(data.charset, 'UTF-8')
        assert.strictEqual(data.canonical, 'https://example.com/rev')
        assert.strictEqual(data.ogTitle, 'OG Reversed')
        assert.strictEqual(data.ogDescription, 'OG Desc Reversed')
        assert.strictEqual(data.ogImage, 'https://example.com/img.jpg')
        assert.strictEqual(data.twitterCard, 'summary')
        assert.strictEqual(data.hasJsonLd, true)
        assert.strictEqual(data.hasViewport, true)
        assert.strictEqual(data.stylesheets, 1)
        assert.strictEqual(data.scripts, 1)
    })

    it('does not confuse data-prefixed attributes with standard attributes', () => {
        const html = `<html data-lang="xx"><head>
            <meta data-name="description" content="wrong">
            <img src="/x.png" data-alt="not-alt">
        </head></html>`
        const data = extractScreenerHtmlData(html)
        assert.strictEqual(data.lang, null)
        assert.strictEqual(data.description, '')
        assert.strictEqual(data.imagesMissingAltCount, 1)
    })

    it('parses adversarial unclosed <meta and <link payloads in linear time under 25ms', () => {
        const cases = [
            { html: '<meta name="description" '.repeat(350), maxMs: 25 },
            { html: '<link rel="canonical" '.repeat(350), maxMs: 25 },
            { html: '<meta name="description" '.repeat(40000), maxMs: 25 }, // ~1 MB unclosed
            { html: '<link rel="canonical" '.repeat(40000), maxMs: 25 }, // ~880 KB unclosed
            { html: '<meta name="description" '.repeat(40000) + '>', maxMs: 50 }, // ~1 MB with single trailing >
        ]
        for (const { html, maxMs } of cases) {
            const start = performance.now()
            const data = extractScreenerHtmlData(html)
            const elapsedMs = performance.now() - start
            assert.strictEqual(data.description, '')
            assert.strictEqual(data.canonical, null)
            assert.ok(elapsedMs < maxMs, `Expected <${maxMs}ms on ${html.length}B payload, got ${elapsedMs.toFixed(2)}ms`)
        }
    })
})
