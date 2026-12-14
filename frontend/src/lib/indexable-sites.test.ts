import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { isIndexableSite as alternativesIsIndexableSite } from './alternatives-page'
import { isIndexableSite, mergeSiteRows, type SiteLike } from './site-merge'

function read(relPath: string): string {
    return readFileSync(new URL(relPath, import.meta.url), 'utf8')
}

function editorSite(slug: string, url: string): SiteLike {
    return {
        slug,
        name: slug,
        url,
        tagline: 'Editor curated site',
        type: 'Web app',
        category: 'Tools',
        accent: 'blue',
        score: 90,
        performance: 88,
        stack: ['Astro'],
        publishedAt: new Date('2026-12-01T00:00:00.000Z'),
        verified: false,
        origin: 'editor',
    }
}

function scanRow(slug: string, url: string, reviewed: boolean) {
    return {
        slug,
        name: slug,
        url,
        tagline: 'Scanned site',
        category: null,
        stack: ['Astro'],
        score: 85,
        performance: 82,
        accessibility: 90,
        seo: 91,
        bestPractices: 89,
        screenshot: null,
        scannedAt: '2026-12-05T00:00:00.000Z',
        verified: false,
        reviewed,
    }
}

describe('canonical isIndexableSite predicate', () => {
    it('is defined once in site-merge.ts and re-exported by alternatives-page.ts', () => {
        assert.strictEqual(alternativesIsIndexableSite, isIndexableSite)
        assert.doesNotMatch(read('./site-merge.ts'), /astro:content/, 'site-merge.ts must stay Astro-free')
    })

    it('admits editor rows and reviewed scans while excluding unreviewed scans', () => {
        const merged = mergeSiteRows(
            [editorSite('curated-a', 'https://curated-a.example')],
            [
                scanRow('unreviewed.example', 'https://unreviewed.example/', false),
                scanRow('reviewed.example', 'https://reviewed.example/', true),
            ],
        )
        const slugs = merged.filter(isIndexableSite).map((site) => site.slug)
        assert.deepStrictEqual(slugs, ['curated-a', 'reviewed.example'])
    })
})

describe('discovery feeds and surfaces share the canonical indexability gate', () => {
    it('content.ts re-exports isIndexableSite and filters getFlatSites in getIndexableSites', () => {
        const source = read('./content.ts')
        assert.match(source, /export\s+\{\s*isIndexableSite\s*\}/, 'content.ts must re-export isIndexableSite')
        assert.match(
            source,
            /export\s+async\s+function\s+getIndexableSites\b[\s\S]*?getFlatSites\(deps\)[\s\S]*?\.filter\(isIndexableSite\)/,
            'getIndexableSites must filter getFlatSites through isIndexableSite',
        )
    })

    for (const feed of [
        { name: '/rss.xml', path: '../pages/rss.xml.ts' },
        { name: '/llms.txt', path: '../pages/llms.txt.ts' },
        { name: '/llms-full.txt', path: '../pages/llms-full.txt.ts' },
    ]) {
        it(`${feed.name} reads from getIndexableSites and never getFlatSites`, () => {
            const source = read(feed.path)
            assert.match(source, /\bgetIndexableSites\s*\(/, `${feed.name} must call getIndexableSites()`)
            assert.doesNotMatch(source, /\bgetFlatSites\b/, `${feed.name} must not bypass the gate with getFlatSites`)
        })
    }

    for (const surface of [
        { name: 'sitemap-pages.ts', path: './sitemap-pages.ts' },
        { name: 'alternatives-page.ts', path: './alternatives-page.ts' },
        { name: 'sites/[slug].astro', path: '../pages/sites/[slug].astro' },
    ]) {
        it(`${surface.name} consumes isIndexableSite with no duplicated inline scan check`, () => {
            const source = read(surface.path)
            assert.match(source, /\bisIndexableSite\b/, `${surface.name} must use isIndexableSite`)
            assert.doesNotMatch(
                source,
                /\.origin\s*===\s*['"]scan['"]/,
                `${surface.name} must not duplicate the inline origin === 'scan' check`,
            )
        })
    }

    it('sites/[slug].astro still builds unreviewed scan profiles with noindex={unreviewedScan}', () => {
        const source = read('../pages/sites/[slug].astro')
        assert.match(source, /getStaticPaths\s*\([\s\S]*?getFlatSites\s*\(/, 'profile routes must still build from getFlatSites')
        assert.match(source, /const\s+unreviewedScan\s*=\s*!isIndexableSite\(site\)/, 'unreviewedScan must derive from isIndexableSite')
        assert.match(source, /noindex=\{unreviewedScan\}/, 'Layout must receive noindex={unreviewedScan}')
    })
})
