/**
 * The eight look faults the picture verdict found at f39e0fe1
 * (visitors-20261224/audit-verdict-7e31db4b96.md, items 3, 6, 8 and 12).
 *
 * Why these are read from the CSS rules and the rendered markup shape rather than
 * from a live page: this package has no Astro renderer in its test run (no test
 * imports a .astro file), and every fault here is a rule or a piece of markup —
 * nothing is computed at runtime. So each pin extracts the rule body the browser
 * would receive (comments stripped, so prose can never satisfy a pin) or the
 * attributes the component's own script reads, and each carries a negative
 * control made of the pre-fix shape.
 *
 * Faults: 1 policy header alignment, 2 the phone search bar, 3 the phone tape
 * pieces, 4 the settings box buttons, 5 the sign-up choices, 6 the rail's booking
 * link, 7 the dark menu logo, 8 the notice's gap under the menu.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isCheckoutOpen } from './checkout'
import { isSellerComplete } from './seller'

const stylesDir = new URL('../styles/', import.meta.url)
const compDir = new URL('../components/', import.meta.url)

const read = (rel: string, base = stylesDir) =>
    readFileSync(new URL(rel, base), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/<!--[\s\S]*?-->/g, '')

/** Declarations of the first rule a pattern's selector opens. '' when absent. */
function bodyAfter(css: string, pattern: RegExp): string {
    const match = pattern.exec(css)
    if (!match) return ''
    const start = match.index + match[0].length
    const end = css.indexOf('}', start)
    return end < 0 ? '' : css.slice(start, end)
}

interface MediaBlock {
    condition: string
    body: string
}

/** Every `@media <condition> { … }` block, with its condition, braces balanced. */
function mediaBlocks(css: string): MediaBlock[] {
    const blocks: MediaBlock[] = []
    const re = /@media([^{]+)\{/g
    let match: RegExpExecArray | null
    while ((match = re.exec(css)) !== null) {
        let depth = 1
        let i = match.index + match[0].length
        const start = i
        while (i < css.length && depth > 0) {
            if (css[i] === '{') depth += 1
            else if (css[i] === '}') depth -= 1
            i += 1
        }
        blocks.push({ condition: match[1].trim(), body: css.slice(start, i - 1) })
    }
    return blocks
}

/** The same CSS with every `@media` block cut out, so a top-level rule can be read alone. */
function withoutMedia(css: string): string {
    let out = ''
    let i = 0
    while (i < css.length) {
        const at = css.indexOf('@media', i)
        if (at < 0) {
            out += css.slice(i)
            break
        }
        out += css.slice(i, at)
        let depth = 0
        let j = css.indexOf('{', at)
        if (j < 0) break
        while (j < css.length) {
            if (css[j] === '{') depth += 1
            else if (css[j] === '}') {
                depth -= 1
                if (depth === 0) break
            }
            j += 1
        }
        i = j + 1
    }
    return out
}

const pxOf = (value: string): number => Number.parseFloat(value) * (value.includes('rem') ? 16 : 1)

const pagesCss = read('components/pages.css')
const tokensCss = read('tokens.css')
const primitivesCss = read('components/primitives.css')
const heroCss = read('components/hero.css')
const cookieCss = read('components/cookie-consent.css')
const layoutCss = read('components/layout.css')
const navigationCss = read('components/navigation.css')

describe('fault 1: the policy date and intro line up with the centred title', () => {
    const headerRule = bodyAfter(pagesCss, /\.privacy-header \.header-content p[^{]*\{/)

    it('centres the header paragraphs as boxes, not only their text', () => {
        assert.match(
            headerRule,
            /margin-inline:\s*auto/,
            'the date and intro are capped by `section p` (66ch) inside a centred header box; without auto margins they sit at the left edge of that measure',
        )
    })

    it('covers the terms header, which has the same shape', () => {
        assert.match(pagesCss, /\.terms-header \.header-content p[^{]*\{[^}]*margin-inline:\s*auto/)
    })

    it('keeps the reading measure the fix is working within', () => {
        assert.match(
            bodyAfter(tokensCss, /^section p\s*\{/m),
            /max-width:\s*66ch/,
            'the 66ch measure stays; the fix centres it under the title instead of removing it',
        )
    })

    it('negative control: the measure alone leaves the paragraphs off-centre', () => {
        const fixture = 'section p { max-width: 66ch; }'
        assert.doesNotMatch(fixture, /margin-inline:\s*auto/)
    })
})

describe('fault 2: the phone search bar stays on one line without the key hint', () => {
    const narrow = mediaBlocks(primitivesCss).filter((block) => /max-width:\s*560px/.test(block.condition))
    const touch = mediaBlocks(primitivesCss).filter((block) => /hover:\s*none|pointer:\s*coarse/.test(block.condition))

    it('never stacks the bar into a column at phone width', () => {
        assert.ok(narrow.length > 0, 'the phone width rules are still there')
        const barRule = bodyAfter(narrow.map((b) => b.body).join('\n'), /\.scan-bar\s*\{/)
        assert.doesNotMatch(barRule, /flex-direction:\s*column/, 'a column bar stacks the button under the field')
        assert.doesNotMatch(barRule, /align-items:\s*stretch/, 'stretching turns the "/" key into a full-width bar')
    })

    it('hides the "/" key hint where there is no keyboard', () => {
        assert.ok(touch.length > 0, 'a hover:none / pointer:coarse block exists')
        const hidden = touch.some((block) => /\.scan-kbd\s*\{[^}]*display:\s*none/.test(block.body))
        assert.ok(hidden, 'a touch screen has no "/" key, so the hint must not show there')
    })

    it('negative control: the old column bar and the visible hint fail both pins', () => {
        const fixture = '@media (max-width: 560px) { .scan-bar { flex-direction: column; align-items: stretch; } }'
        const block = mediaBlocks(fixture)[0].body
        assert.match(bodyAfter(block, /\.scan-bar\s*\{/), /flex-direction:\s*column/)
        assert.doesNotMatch(block, /\.scan-kbd\s*\{[^}]*display:\s*none/)
    })
})

describe('fault 3: the phone tape pieces stay on the note they hold', () => {
    const phone = mediaBlocks(heroCss).filter((block) => /max-width:\s*959px/.test(block.condition))
    const tapeRule = bodyAfter(phone.map((block) => block.body).join('\n'), /\.hero-tape\s*\{/)

    it('keeps the note a containing block so its two tape pieces anchor to it', () => {
        assert.match(tapeRule, /position:\s*relative/, 'position: static let the pieces fall to the section edges')
    })

    it('cancels the desktop offsets so the note does not move', () => {
        assert.match(tapeRule, /top:\s*auto/)
        assert.match(tapeRule, /right:\s*auto/)
    })

    it('negative control: position static fails the anchor pin', () => {
        const fixture = '.hero-tape { align-self: center; position: static; display: block; }'
        assert.doesNotMatch(bodyAfter(fixture, /\.hero-tape\s*\{/), /position:\s*relative/)
    })
})

describe('fault 4: the settings box buttons meet the 44px floor', () => {
    const settingsId = /<Modal\s+id="([^"]+)"/.exec(read('CookieConsent.astro', compDir))?.[1] ?? ''
    const phoneBlocks = mediaBlocks(cookieCss).filter((block) => /max-width:\s*768px/.test(block.condition))
    const phoneRule = phoneBlocks.length > 0 ? bodyAfter(phoneBlocks[0].body, new RegExp(`#${settingsId} \\.btn[^{]*\\{`)) : ''
    const desktopRule = bodyAfter(withoutMedia(cookieCss), new RegExp(`#${settingsId} \\.btn[^{]*\\{`))

    it('finds the dialog the component actually renders', () => {
        assert.equal(settingsId, 'cookie-settings', 'the settings dialog id is the one the stylesheet targets')
    })

    it('gives the dialog buttons the large control height on a phone', () => {
        assert.match(phoneRule, /min-height:\s*var\(--input-height-lg\)/, 'the 38px standard height is under the touch floor')
        assert.match(phoneRule, /height:\s*auto/)
    })

    it('resolves that token to 44px', () => {
        const value = /--input-height-lg:\s*([^;]+);/.exec(tokensCss)?.[1]?.trim() ?? ''
        assert.ok(pxOf(value) >= 44, `--input-height-lg must be at least 44px; found ${value || 'nothing'}`)
    })

    it('negative control: the notice rule does not reach the dialog buttons', () => {
        const fixture = '@media (max-width: 768px) { .cookie-consent .btn { min-height: var(--input-height-lg); } }'
        const block = mediaBlocks(fixture)[0].body
        assert.equal(bodyAfter(block, /#cookie-settings \.btn[^{]*\{/), '', 'the dialog is a sibling of the notice band, not inside it')
    })

    it('leaves the shared rule alone and adds nothing on desktop', () => {
        assert.match(bodyAfter(cookieCss, /\.cookie-consent \.btn\s*\{/), /min-height:\s*var\(--space-8\)/)
        assert.equal(desktopRule, '', 'the dialog keeps the standard control height above 768px')
    })
})

describe('fault 5: the sign-up offers only what exists', () => {
    const waitlist = read('Waitlist.astro', compDir)
    const chips = [...waitlist.matchAll(/<button[^>]*class="chip interest-chip"[^>]*>([\s\S]*?)<\/button>/g)].map(
        (match) => ({
            interest: /data-interest="([^"]+)"/.exec(match[0])?.[1] ?? '',
            label: match[1].trim(),
        }),
    )

    it('offers the two choices that are real', () => {
        assert.deepEqual(
            chips.map((chip) => chip.interest),
            ['audits', 'launches'],
            'Weekly Curations and Public API do not exist, so they are not offered',
        )
        assert.deepEqual(
            chips.map((chip) => chip.label),
            ['Verified Audits', 'Maker Launches'],
        )
    })

    it('keeps the attributes the form script reads off each chip', () => {
        for (const chip of chips) {
            const tag = waitlist.match(new RegExp(`<button[^>]*data-interest="${chip.interest}"[^>]*>`))?.[0] ?? ''
            assert.match(tag, /aria-pressed="false"/, `${chip.interest} must start unpressed`)
            assert.match(tag, /data-selected="false"/, `${chip.interest} must start unselected`)
        }
    })

    it('leaves the rest of the form working', () => {
        assert.match(waitlist, /<form class="waitlist-form" id="waitlist-form"/)
        assert.match(waitlist, /id="email-input"[\s\S]*?required/)
        assert.match(waitlist, /<button type="submit" class="btn btn-primary" id="submit-btn"/)
    })

    it('negative control: the old four-chip set fails the offered-choices pin', () => {
        const fixture = ['audits', 'discovery', 'launches', 'api']
        assert.notDeepEqual(fixture, ['audits', 'launches'])
    })
})

describe('fault 6: the rail offers booking only while booking is open', () => {
    const rail = read('BoardRail.astro', compDir)

    it('renders the booking link only when the site says checkout is open', () => {
        assert.match(
            rail,
            /\{checkoutOpen\s*&&\s*\(?\s*<a href="\/sponsor\/">Book a slot<\/a>\s*\)?\}/,
            'a link to buy a slot that is not for sale is the fault the verdict found',
        )
    })

    it('reads the same closed/open lever the rest of the site uses', () => {
        assert.match(rail, /const checkoutOpen = isCheckoutOpen\(import\.meta\.env\)/)
        assert.equal(isCheckoutOpen({}), false, 'closed unless the deploy says open')
        assert.equal(isCheckoutOpen({ PUBLIC_CHECKOUT_OPEN: 'true' }), isSellerComplete(), 'and closed while a seller detail is missing')
    })

    it('keeps the sponsored label whatever the state', () => {
        assert.match(rail, /Sponsored — labelled, never affects ranking\./)
    })

    it('negative control: the bare link fails the gate pin', () => {
        const fixture = '<p class="method-note">Sponsored — labelled, never affects ranking. <a href="/sponsor/">Book a slot</a></p>'
        assert.doesNotMatch(fixture, /\{checkoutOpen\s*&&/)
    })
})

describe('fault 7: the logo reads in dark mode, in the menu and the footer', () => {
    const baseRule = bodyAfter(navigationCss, /\.whyknot-logo-img\s*\{/)
    const darkRule = bodyAfter(navigationCss, /:root\[data-theme="dark"\] \.whyknot-logo-img\s*\{/)

    it('leaves the mark untouched in light mode', () => {
        assert.match(baseRule, /height:\s*36px/)
        assert.doesNotMatch(baseRule, /filter:/, 'the light menu shows the mark as drawn')
    })

    it('lifts the same mark where the theme is dark', () => {
        assert.match(
            darkRule,
            /filter:\s*brightness\(1\.[5-9]\d*\)/,
            'the strands are near the dark background, so the drawn mark is lifted rather than redrawn',
        )
    })

    it('does not introduce a second logo or a colour value', () => {
        assert.doesNotMatch(darkRule, /background-image|url\(|#[0-9a-f]{3,8}\b/i)
        const logo = read('Logo.astro', compDir)
        assert.match(logo, /src="\/images\/logo-192\.png"/, 'still the one mark the site ships')
    })

    it('negative control: the unfiltered dark rule fails the lift pin', () => {
        const fixture = ':root[data-theme="dark"] .whyknot-logo-img { opacity: 1; }'
        assert.doesNotMatch(bodyAfter(fixture, /\.whyknot-logo-img\s*\{/), /filter:/)
    })
})

describe('fault 8: the notice keeps the same top gap as page content', () => {
    const sectionSpacing = bodyAfter(layoutCss, /^\.section\s*\{/m).match(/padding-block:\s*([^;]+);/)?.[1]?.trim() ?? ''
    const noticeRule = bodyAfter(cookieCss, /\.cookie-consent\s*\{/)
    const noticeGap = noticeRule.match(/margin-top:\s*([^;]+);/)?.[1]?.trim() ?? ''

    it('takes the section spacing as its gap under the menu', () => {
        assert.ok(sectionSpacing.length > 0, 'page content starts with `.section` padding')
        assert.equal(
            noticeGap,
            sectionSpacing,
            `the notice is the first thing in <main>, so it needs the gap page content starts with; found "${noticeGap}"`,
        )
    })

    it('negative control: a notice with no top gap butts against the menu', () => {
        const fixture = '.cookie-consent { background: var(--color-bg-alt); padding: var(--space-4); }'
        assert.equal(bodyAfter(fixture, /\.cookie-consent\s*\{/).match(/margin-top:/), null)
    })
})
