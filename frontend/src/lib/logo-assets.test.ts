import { describe, it } from 'node:test'
import assert from 'node:assert'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

const FRONTEND_DIR = resolve(import.meta.dirname, '../..')
const REPO_DIR = resolve(FRONTEND_DIR, '..')
const ADMIN_DIR = join(REPO_DIR, 'admin')

const LEGACY_LOGO_URL = '/images/logo-y-knot-transparent.png'
const BASELINE_BYTES = 1_057_460
const MAX_WEBP_LOGO_BYTES = 16 * 1024
const MAX_FAVICON_32_BYTES = 8 * 1024
const MAX_APPLE_TOUCH_ICON_BYTES = 64 * 1024

function collectHtmlFiles(dir: string): string[] {
    const results: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const fullPath = join(dir, entry.name)
        if (entry.isDirectory()) {
            results.push(...collectHtmlFiles(fullPath))
        } else if (entry.isFile() && entry.name.endsWith('.html')) {
            results.push(fullPath)
        }
    }
    return results
}

function extractTagHref(html: string, rel: string): string | null {
    const tagRegex = new RegExp(`<link\\b[^>]*\\brel="${rel}"[^>]*>`, 'i')
    const tagMatch = html.match(tagRegex)
    if (!tagMatch) return null
    const hrefMatch = tagMatch[0].match(/\bhref="([^"]+)"/i)
    return hrefMatch ? hrefMatch[1] : null
}

describe('logo and favicon asset optimization', () => {
    it('moves transparent master logos into src/assets and keeps JSON-LD logo in public', () => {
        assert.strictEqual(
            existsSync(join(FRONTEND_DIR, 'public/images/logo-y-knot-transparent.png')),
            false,
            'frontend/public/images/logo-y-knot-transparent.png should be removed',
        )
        assert.strictEqual(
            existsSync(join(ADMIN_DIR, 'public/images/logo-y-knot-transparent.png')),
            false,
            'admin/public/images/logo-y-knot-transparent.png should be removed',
        )
        assert.strictEqual(
            existsSync(join(FRONTEND_DIR, 'src/assets/logo-y-knot-transparent.png')),
            true,
            'frontend/src/assets/logo-y-knot-transparent.png should exist',
        )
        assert.strictEqual(
            existsSync(join(ADMIN_DIR, 'src/assets/logo-y-knot-transparent.png')),
            true,
            'admin/src/assets/logo-y-knot-transparent.png should exist',
        )
        assert.strictEqual(
            existsSync(join(FRONTEND_DIR, 'public/images/logo-y-knot.png')),
            true,
            'frontend/public/images/logo-y-knot.png must remain for JSON-LD structured data',
        )
    })

    it('never references the legacy static transparent logo path in source templates', () => {
        const templates = [
            join(FRONTEND_DIR, 'src/components/Logo.astro'),
            join(FRONTEND_DIR, 'src/components/Head.astro'),
            join(ADMIN_DIR, 'src/layouts/AdminLayout.astro'),
            join(ADMIN_DIR, 'src/pages/index.astro'),
        ]
        for (const filePath of templates) {
            const content = readFileSync(filePath, 'utf8')
            assert.strictEqual(
                content.includes(LEGACY_LOGO_URL),
                false,
                `${filePath} should not reference ${LEGACY_LOGO_URL}`,
            )
        }
    })

    it('emits sized _astro/ WebP logos and PNG favicons within byte budgets in frontend/dist', () => {
        const distDir = join(FRONTEND_DIR, 'dist')
        if (!existsSync(join(distDir, 'index.html'))) {
            return
        }

        assert.strictEqual(
            existsSync(join(distDir, 'images/logo-y-knot-transparent.png')),
            false,
            'frontend/dist/images/logo-y-knot-transparent.png should not be emitted',
        )

        const htmlFiles = collectHtmlFiles(distDir)
        assert.ok(htmlFiles.length > 0, 'Expected built HTML files in frontend/dist')

        for (const htmlFile of htmlFiles) {
            const html = readFileSync(htmlFile, 'utf8')
            assert.strictEqual(
                html.includes(LEGACY_LOGO_URL),
                false,
                `${htmlFile} should not reference ${LEGACY_LOGO_URL}`,
            )
        }

        const indexHtml = readFileSync(join(distDir, 'index.html'), 'utf8')

        const faviconHref = extractTagHref(indexHtml, 'icon')
        assert.ok(
            faviconHref && /^\/_astro\/logo-y-knot-transparent\.[^"]+\.png$/.test(faviconHref),
            `Expected /_astro/ PNG favicon href, got: ${String(faviconHref)}`,
        )
        assert.ok(
            /<link\b[^>]*\brel="icon"[^>]*\bsizes="32x32"[^>]*>/i.test(indexHtml),
            'Expected rel="icon" link to declare sizes="32x32"',
        )

        const appleTouchHref = extractTagHref(indexHtml, 'apple-touch-icon')
        assert.ok(
            appleTouchHref && /^\/_astro\/logo-y-knot-transparent\.[^"]+\.png$/.test(appleTouchHref),
            `Expected /_astro/ PNG apple-touch-icon href, got: ${String(appleTouchHref)}`,
        )
        assert.ok(
            /<link\b[^>]*\brel="apple-touch-icon"[^>]*\bsizes="180x180"[^>]*>/i.test(indexHtml),
            'Expected rel="apple-touch-icon" link to declare sizes="180x180"',
        )

        const faviconBytes = statSync(join(distDir, faviconHref)).size
        const appleTouchBytes = statSync(join(distDir, appleTouchHref)).size
        assert.ok(
            faviconBytes > 0 && faviconBytes <= MAX_FAVICON_32_BYTES,
            `32x32 PNG favicon (${faviconBytes} B) should be <= ${MAX_FAVICON_32_BYTES} B`,
        )
        assert.ok(
            appleTouchBytes > 0 && appleTouchBytes <= MAX_APPLE_TOUCH_ICON_BYTES,
            `180x180 PNG apple-touch-icon (${appleTouchBytes} B) should be <= ${MAX_APPLE_TOUCH_ICON_BYTES} B`,
        )

        const logoImgMatches = [...indexHtml.matchAll(/<img\b[^>]*\bclass="[^"]*\bwhyknot-logo-img\b[^"]*"[^>]*>/gi)]
        assert.ok(logoImgMatches.length >= 2, 'Expected header and footer .whyknot-logo-img elements')

        const referencedWebpAssets = new Set<string>()
        for (const [imgTag] of logoImgMatches) {
            const srcMatch = imgTag.match(/\bsrc="([^"]+)"/i)
            assert.ok(
                srcMatch && /^\/_astro\/logo-y-knot-transparent\.[^"]+\.webp$/.test(srcMatch[1]),
                `Expected WebP src on logo <img>, got: ${imgTag}`,
            )
            referencedWebpAssets.add(srcMatch[1])

            const srcsetMatch = imgTag.match(/\bsrcset="([^"]+)"/i)
            assert.ok(srcsetMatch, `Expected srcset with 1x/2x/3x densities on logo <img>: ${imgTag}`)
            for (const density of ['1x', '2x', '3x']) {
                assert.ok(
                    srcsetMatch[1].includes(density),
                    `Expected ${density} entry in logo srcset: ${srcsetMatch[1]}`,
                )
            }
            for (const entry of srcsetMatch[1].split(',')) {
                const assetPath = entry.trim().split(/\s+/)[0]
                assert.ok(
                    /^\/_astro\/logo-y-knot-transparent\.[^"]+\.webp$/.test(assetPath),
                    `Expected WebP asset in srcset, got: ${assetPath}`,
                )
                referencedWebpAssets.add(assetPath)
            }
        }

        for (const assetPath of referencedWebpAssets) {
            const fullPath = join(distDir, assetPath)
            assert.ok(existsSync(fullPath), `Expected emitted WebP logo asset to exist: ${fullPath}`)
            const size = statSync(fullPath).size
            assert.ok(
                size > 0 && size <= MAX_WEBP_LOGO_BYTES && size < BASELINE_BYTES,
                `WebP logo asset ${assetPath} (${size} B) should be <= ${MAX_WEBP_LOGO_BYTES} B`,
            )
        }
    })

    it('emits sized _astro/ PNG favicons within byte budgets in admin/dist', () => {
        const adminDistDir = join(ADMIN_DIR, 'dist')
        if (!existsSync(join(adminDistDir, 'index.html'))) {
            return
        }

        assert.strictEqual(
            existsSync(join(adminDistDir, 'images/logo-y-knot-transparent.png')),
            false,
            'admin/dist/images/logo-y-knot-transparent.png should not be emitted',
        )

        const htmlFiles = collectHtmlFiles(adminDistDir)
        assert.ok(htmlFiles.length >= 4, 'Expected built HTML files in admin/dist')

        for (const htmlFile of htmlFiles) {
            const html = readFileSync(htmlFile, 'utf8')
            assert.strictEqual(
                html.includes(LEGACY_LOGO_URL),
                false,
                `${htmlFile} should not reference ${LEGACY_LOGO_URL}`,
            )
        }

        const indexHtml = readFileSync(join(adminDistDir, 'index.html'), 'utf8')
        const faviconHref = extractTagHref(indexHtml, 'icon')
        const appleTouchHref = extractTagHref(indexHtml, 'apple-touch-icon')

        assert.ok(
            faviconHref && /^\/_astro\/logo-y-knot-transparent\.[^"]+\.png$/.test(faviconHref),
            `Expected /_astro/ PNG favicon href in admin, got: ${String(faviconHref)}`,
        )
        assert.ok(
            appleTouchHref && /^\/_astro\/logo-y-knot-transparent\.[^"]+\.png$/.test(appleTouchHref),
            `Expected /_astro/ PNG apple-touch-icon href in admin, got: ${String(appleTouchHref)}`,
        )

        const faviconBytes = statSync(join(adminDistDir, faviconHref)).size
        const appleTouchBytes = statSync(join(adminDistDir, appleTouchHref)).size
        assert.ok(
            faviconBytes > 0 && faviconBytes <= MAX_FAVICON_32_BYTES,
            `Admin 32x32 PNG favicon (${faviconBytes} B) should be <= ${MAX_FAVICON_32_BYTES} B`,
        )
        assert.ok(
            appleTouchBytes > 0 && appleTouchBytes <= MAX_APPLE_TOUCH_ICON_BYTES,
            `Admin 180x180 PNG apple-touch-icon (${appleTouchBytes} B) should be <= ${MAX_APPLE_TOUCH_ICON_BYTES} B`,
        )
    })
})
