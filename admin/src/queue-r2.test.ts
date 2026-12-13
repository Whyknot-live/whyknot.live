/**
 * AUDIT-1213 step-6 re-score, fix round 2 cluster C (SCR-67/68/69, 13 Dec 2026):
 * - SCR-67: claims stat ("All awaiting review" = pending+verified, backend
 *   admin-claims.ts CLAIM_REVIEWABLE_STATUSES) vs the default Pending filter
 *   (exact status) contradicted on one screen. The default view must be the
 *   awaiting scope, so stat == default-view total by construction.
 * - SCR-68: light row separators invisible (rgba white on white), SITE cell
 *   taglines stacking 4-5 lines, SLOT DATE/CREATED wrapping, status chips
 *   orphaning (wrap-even replaces the M4 3+2 grid — see queue-rows.test.ts
 *   D5 deliberate update), count floating away from Refresh, pale topic
 *   chips in light, unequal wrapping action buttons.
 * - SCR-69: #replySection had no top margin, so the Maker replies slab sat
 *   flush on the reviews table ("sticker on sticker"); the seam gets the
 *   shared 2rem section spacing token.
 * Source guards, house pattern (queue-rows/queue-visuals style). Tokens are
 * read-only (synced from frontend).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const claimsPage = readFileSync(new URL('./pages/claims.astro', import.meta.url), 'utf8')
const submissionsPage = readFileSync(new URL('./pages/submissions.astro', import.meta.url), 'utf8')
const reviewsPage = readFileSync(new URL('./pages/reviews.astro', import.meta.url), 'utf8')
const adminCss = readFileSync(new URL('./styles/admin.css', import.meta.url), 'utf8')
const submissionsCss = readFileSync(new URL('./styles/submissions.css', import.meta.url), 'utf8')
const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8')

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`))
    return match?.[1] ?? ''
}

// ---- SCR-67: default view scope == stat scope ----
describe('R2-67: claims default view is the awaiting scope the stat counts', () => {
    const coherent = (source: string) =>
        /let currentStatus = 'awaiting'/.test(source) &&
        /<option value="awaiting"[^>]*>/.test(source) &&
        /statusFilter\.value = 'awaiting'/.test(source) &&
        /<div class="stat-label">All awaiting review<\/div>/.test(source)

    it('pins default awaiting filter + awaiting option + awaiting stat label', () => {
        assert.strictEqual(coherent(claimsPage), true, 'default filter scope matches the stat scope (pending+verified)')
        assert.match(claimsPage, /<option value="awaiting"[^>]*>Awaiting review<\/option>/, 'label short enough to paint whole in the closed select (scope documented at backend + stat)')
        assert.match(claimsPage, /<option value="pending">Pending<\/option>/, 'exact Pending stays available as its own scope')
    })

    it('negative control: the pre-fix pending-default page fails coherence', () => {
        const fixture = claimsPage
            .replace("let currentStatus = 'awaiting'", "let currentStatus = 'pending'")
            .replace("statusFilter.value = 'awaiting'", "statusFilter.value = 'pending'")
        assert.strictEqual(coherent(fixture), false, 'exact-pending default must not pass (stat would count verified too)')
    })
})

// ---- SCR-68a: light separators use the border token, never rgba white ----
describe('R2-68: data-table separators are the border token in both themes', () => {
    const tokenBorder = (body: string) =>
        /border-bottom:\s*1px solid var\(--color-border\)/.test(body) &&
        !/rgba\(255,\s*255,\s*255/.test(body)

    it('pins .data-table td + th on var(--color-border)', () => {
        assert.strictEqual(tokenBorder(ruleBody(adminCss, /\.data-table td/)), true, 'row separator is the token border')
        assert.strictEqual(tokenBorder(ruleBody(adminCss, /\.data-table th(?![\w-])/)), true, 'header separator is the token border')
    })

    it('pins the submissions reason-row separator on the token too', () => {
        assert.strictEqual(tokenBorder(ruleBody(submissionsCss, /\.reason-row td/)), true)
    })

    it('negative control: the pre-fix rgba-white separator fails', () => {
        const fixture = '.data-table td { padding: 1rem; border-bottom: 1px solid rgba(255, 255, 255, 0.05); }'
        assert.strictEqual(tokenBorder(ruleBody(fixture, /\.data-table td/)), false, 'invisible-on-light separator must not pass')
    })
})

// ---- SCR-68b: SITE cell clamp with full text kept in title ----
describe('R2-68: site name/tagline are clamped, full text in title', () => {
    it('pins name nowrap+ellipsis and tagline 2-line clamp in submissions.css', () => {
        const nameBody = ruleBody(submissionsCss, /\.sub-site-name/)
        assert.match(nameBody, /white-space:\s*nowrap/)
        assert.match(nameBody, /text-overflow:\s*ellipsis/)
        assert.match(nameBody, /overflow:\s*hidden/)
        const tagBody = ruleBody(submissionsCss, /\.sub-tagline/)
        assert.match(tagBody, /-webkit-line-clamp:\s*2/)
        assert.match(tagBody, /overflow:\s*hidden/)
        assert.match(ruleBody(submissionsCss, /\.sub-site-cell/), /min-width:/, 'site column gets a floor width')
    })

    it('pins title attributes carrying the full name + tagline, and cell classes', () => {
        assert.match(submissionsPage, /siteCell\.className = 'sub-site-cell'/)
        assert.match(submissionsPage, /nameStrong\.className = 'sub-site-name'/)
        assert.match(submissionsPage, /nameStrong\.title = sub\.name \|\| sub\.slug/)
        assert.match(submissionsPage, /tagline\.className = 'cell-sub sub-tagline'/)
        assert.match(submissionsPage, /tagline\.title = sub\.tagline/)
    })

    it('negative control: an unclamped tagline div fails', () => {
        const fixture = ".cell-sub { max-width: 26ch; overflow-wrap: anywhere; }"
        assert.doesNotMatch(ruleBody(fixture, /\.sub-tagline/), /-webkit-line-clamp/, 'old stacking tagline must not pass')
    })
})

// ---- SCR-68c: dates one line, tabular ----
describe('R2-68: slot/created dates are nowrap tabular', () => {
    it('pins .sub-date-cell nowrap + tabular numerals', () => {
        const body = ruleBody(submissionsCss, /\.sub-date-cell/)
        assert.match(body, /white-space:\s*nowrap/)
        assert.match(body, /font-variant-numeric:\s*tabular-nums/)
    })

    it('pins slot + created cells carry the date class', () => {
        assert.match(submissionsPage, /slotCell\.className = 'sub-date-cell'/)
        assert.match(submissionsPage, /dateCell\.className = 'sub-date-cell'/)
    })

    it('negative control: a plain td fails the nowrap pin', () => {
        assert.doesNotMatch(ruleBody('.data-table td { padding: 1rem; }', /\.sub-date-cell/), /white-space/, 'no date class, no nowrap')
    })
})

// ---- SCR-68d: count grouped with Refresh ----
describe('R2-68: result count sits grouped with Refresh in one pill', () => {
    it('pins the queue-result-group wrapper holding count then Refresh', () => {
        const m = submissionsPage.match(/<div class="control-actions queue-result-group">[\s\S]*?<\/div>/)
        assert.ok(m, 'grouped control-actions wrapper exists')
        assert.ok(m![0].indexOf('id="resultCount"') < m![0].indexOf('id="refreshBtn"'), 'count precedes Refresh inside the group')
        assert.match(ruleBody(submissionsCss, /\.queue-result-group(?![\w-])/), /border:\s*1px solid var\(--color-border\)/, 'group reads as one bordered unit')
        assert.match(ruleBody(submissionsCss, /\.queue-result-group/), /border-radius:\s*(var\(--radius-full\)|999px)/)
    })

    it('pins the grouped count loses the select-alignment float (no min-width/padding-bottom)', () => {
        const body = ruleBody(submissionsCss, /\.queue-result-group \.result-count/)
        assert.match(body, /padding-bottom:\s*0/)
        assert.match(body, /white-space:\s*nowrap/)
        assert.match(body, /font-variant-numeric:\s*tabular-nums/)
    })

    it('negative control: the shared .result-count float fails the grouped pin', () => {
        const fixture = '.result-count { min-width: 140px; padding-bottom: 1.5rem; }'
        assert.doesNotMatch(ruleBody(fixture, /\.queue-result-group \.result-count/), /padding-bottom:\s*0/, 'floating count must not pass')
    })
})

// ---- SCR-68e: equal-width row-wrapped actions ----
describe('R2-68: row actions are equal-width, nowrap, one deliberate column stack', () => {
    it('pins .action-group as a single-column grid of full-width buttons', () => {
        const group = ruleBody(submissionsCss, /\.action-group/)
        assert.match(group, /display:\s*grid/)
        assert.match(group, /grid-template-columns:\s*minmax\(0,\s*1fr\)/)
        const btn = ruleBody(submissionsCss, /\.action-btn(?![\w:-])/)
        assert.match(btn, /width:\s*100%/)
        assert.match(btn, /white-space:\s*nowrap/)
        assert.match(btn, /min-height:\s*2\.75rem/, 'equal 44px targets, no 2-line wrap height')
        assert.match(ruleBody(submissionsCss, /\.sub-actions-cell/), /min-width:/, 'actions column sized for the longest label')
        assert.match(submissionsPage, /actionsCell\.className = 'sub-actions-cell'/)
    })

    it('negative control: the pre-fix flex-wrap group fails', () => {
        const fixture = '.action-group { display: flex; flex-wrap: wrap; gap: 0.5rem; }'
        assert.doesNotMatch(ruleBody(fixture, /\.action-group/), /display:\s*grid/, 'unequal natural-width wrap must not pass')
    })
})

// ---- SCR-68f: topic chips clear contrast in light ----
type Rgb = { r: number; g: number; b: number }
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
})
const tokenHex = (name: string): string => {
    const m = tokens.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
    assert.ok(m, `${name} token exists`)
    return m![1]
}
const luminance = ({ r, g, b }: Rgb): number => {
    const f = (c: number) => {
        c /= 255
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
const ratio = (a: Rgb, b: Rgb): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
}
const mixRgb = (a: Rgb, b: Rgb, p: number): Rgb => ({
    r: Math.round((a.r * p + b.r * (100 - p)) / 100),
    g: Math.round((a.g * p + b.g * (100 - p)) / 100),
    b: Math.round((a.b * p + b.b * (100 - p)) / 100),
})

describe('R2-68: topic chips clear 4.5:1 in light', () => {
    // .interest-badge bg is a teal gradient stop at 15%/10% over the white
    // surface; the 15% stop is the darker (worst) end. Light-only override
    // moves the text from accent-200 (1.3:1) to accent-700.
    const badgeBg = () => mixRgb(hexRgb(tokenHex('--color-accent-400')), hexRgb(tokenHex('--color-surface')), 15)

    it('pins the light topics override to accent-700 text', () => {
        const m = submissionsCss.match(/:root:not\(\[data-theme=dark\]\) \.sub-topics-cell \.interest-badge\s*\{([^}]*)\}/)
        assert.ok(m, 'light-only topics override exists')
        assert.match(m![1], /color:\s*var\(--color-accent-700\)/)
        assert.match(submissionsPage, /topicsCell\.className = 'sub-topics-cell'/)
    })

    it('accent-700 on the badge wash clears 4.5:1 in light', () => {
        const fg = hexRgb(tokenHex('--color-accent-700'))
        assert.ok(ratio(fg, badgeBg()) >= 4.5, `ratio ${ratio(fg, badgeBg()).toFixed(2)} >= 4.5`)
    })

    it('negative control: the pre-fix accent-200 text fails the same computation', () => {
        const fg = hexRgb(tokenHex('--color-accent-200'))
        assert.ok(ratio(fg, badgeBg()) < 4.5, `accent-200 ratio ${ratio(fg, badgeBg()).toFixed(2)} must not pass`)
    })
})

// ---- SCR-69: reply section spacing seam ----
describe('R2-69: Maker replies section is spaced from the reviews table', () => {
    const spaced = (source: string) =>
        /#replySection\s*\{[^}]*margin-top:\s*var\(--space-8\)/.test(source)

    it('pins margin-top var(--space-8) (2rem section token) on #replySection', () => {
        assert.strictEqual(spaced(reviewsPage), true, 'reply section carries the top-margin seam')
        assert.match(tokens, /--space-8:\s*2rem/, 'space-8 token is 2rem as in the shared slab rhythm')
    })

    it('negative control: the pre-fix style block (no #replySection rule) fails', () => {
        const fixture = '.queue-actions { display: flex; gap: 0.5rem; }'
        assert.strictEqual(spaced(fixture), false, 'flush sections must not pass')
    })
})
