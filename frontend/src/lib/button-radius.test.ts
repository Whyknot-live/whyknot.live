/**
 * Guards the button radius split (6 Dec 2026).
 *
 * Jay's pick: every primary call to action is a pill, secondary buttons keep 6px
 * corners. DESIGN.md:71 already said `--btn-radius = full`, but nothing read it:
 * `.btn` carried `--radius-md`, so every button on the site was a 6px rectangle.
 *
 * Two things this holds:
 *   1. the radius has exactly one owner per variant — the base `.btn` (pill, via
 *      `--btn-radius`) or a secondary variant (6px) — never a size utility;
 *   2. the token is real: `--btn-radius` resolves to the 999px pill.
 *
 * Read from the real tokens.css with comments stripped, so explanatory prose can
 * never satisfy an assertion on its own. Blocks are matched from a line start
 * because the file has several legacy `.btn-lg` copies; a size utility that
 * re-adds a radius is exactly the drift this catches.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const tokensSource = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
const source = readFileSync(new URL('../styles/legacy.css', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')

function blocks(selector: string): string[] {
    return [...source.matchAll(new RegExp(`^\\${selector}\\s*\\{([^}]*)\\}`, 'gm'))].map((m) => m[1])
}

function radiusOf(selector: string): string {
    const all = blocks(selector)
    assert.ok(all.length > 0, `legacy.css must define ${selector}`)
    const decl = all[all.length - 1].match(/border-radius\s*:\s*([^;]+);/)
    assert.ok(decl, `${selector} must declare border-radius`)
    return decl[1].trim()
}

describe('the primary button radius', () => {
    it('is the pill token, not a 6px corner', () => {
        assert.equal(
            radiusOf('.btn'),
            'var(--btn-radius)',
            `.btn must take --btn-radius; found "${radiusOf('.btn')}"`,
        )
    })

    it('resolves to the full 999px radius', () => {
        const token = /--btn-radius\s*:\s*([^;]+);/.exec(tokensSource)?.[1]?.trim()
        assert.equal(token, 'var(--radius-full)', `--btn-radius must be var(--radius-full); found "${token}"`)
        const full = /--radius-full\s*:\s*([0-9.]+)px/.exec(tokensSource)?.[1]
        assert.equal(Number(full), 999, `--radius-full must be 999px; found ${full}`)
    })

    it('stays a pill on the filled status variants', () => {
        for (const variant of ['.btn-primary', '.btn-success', '.btn-warning', '.btn-danger', '.btn-info']) {
            assert.doesNotMatch(
                blocks(variant).join('\n'),
                /border-radius/,
                `${variant} is a filled button and must inherit the pill from .btn`,
            )
        }
    })
})

describe('the secondary button radius', () => {
    it('keeps a 6px corner on the quiet variants', () => {
        for (const variant of ['.btn-secondary', '.btn-ghost', '.btn-outline']) {
            assert.equal(
                radiusOf(variant),
                'var(--radius-md)',
                `${variant} must take var(--radius-md); found "${radiusOf(variant)}"`,
            )
        }
    })
})

describe('the cookie settings buttons', () => {
    const cookieConsent = readFileSync(new URL('../components/CookieConsent.astro', import.meta.url), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/<!--[\s\S]*?-->/g, '')

    function buttonClassWith(markup: string, attr: string): string | null {
        const tags = markup.match(/<button[^>]*>/g) ?? []
        const tag = tags.find((t) => t.includes(attr))
        if (!tag) return null
        return tag.match(/class="([^"]*)"/)?.[1] ?? null
    }

    function hasBtnOutline(markup: string, attr: string): boolean {
        const cls = buttonClassWith(markup, attr)
        return cls !== null && cls.split(/\s+/).includes('btn-outline')
    }

    it('keeps Close settings on the 6px secondary variant, not the bare pill', () => {
        assert.ok(
            hasBtnOutline(cookieConsent, 'data-modal-close'),
            'the data-modal-close button must carry btn-outline (dismiss = secondary, 6px)',
        )
    })

    it('keeps Reset on the 6px secondary variant beside it', () => {
        assert.ok(
            hasBtnOutline(cookieConsent, 'data-cookie-reset'),
            'the data-cookie-reset button must carry btn-outline',
        )
    })

    it('negative control: a bare class="btn" close button fails the same extraction', () => {
        const fixture = '<button type="button" class="btn" data-modal-close>Close settings</button>'
        assert.equal(buttonClassWith(fixture, 'data-modal-close'), 'btn')
        assert.equal(hasBtnOutline(fixture, 'data-modal-close'), false, 'bare btn must not count as secondary')
    })
})

describe('the button size utilities', () => {
    it('never own a radius, so the variant decides the shape', () => {
        for (const size of ['.btn-sm', '.btn-lg', '.btn-xl']) {
            for (const block of blocks(size)) {
                assert.doesNotMatch(
                    block,
                    /border-radius/,
                    `${size} must not set border-radius; the variant owns it`,
                )
            }
        }
    })
})
