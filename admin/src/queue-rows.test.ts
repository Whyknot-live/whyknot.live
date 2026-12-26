/**
 * AUDIT-1213 M4 queue-rows (SCR-67..70, 13 Dec 2026): claims stat vs filtered
 * count must never contradict, no glued duration units, equal-width
 * Approve/Reject with a danger-toned Reject, submission hosts must not break
 * mid-word, submission filter chips must not orphan, and the comments empty
 * copy must name the active filter. Source guards over the four queue pages
 * + submissions.css, house pattern (queue-visuals/chrome-visuals style).
 * Token contrast is computed from tokens.css (read-only, synced).
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const claimsPage = readFileSync(new URL('./pages/claims.astro', import.meta.url), 'utf8')
const reviewsPage = readFileSync(new URL('./pages/reviews.astro', import.meta.url), 'utf8')
const submissionsPage = readFileSync(new URL('./pages/submissions.astro', import.meta.url), 'utf8')
const submissionsCss = readFileSync(new URL('./styles/submissions.css', import.meta.url), 'utf8')
const commentsPage = readFileSync(new URL('./pages/comments.astro', import.meta.url), 'utf8')
const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8')

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`))
    return match?.[1] ?? ''
}

// ---- token contrast (mirrors queue-visuals FSA-04c calc) ----
type Rgb = { r: number; g: number; b: number }
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
})
const DARK_FROM = tokens.indexOf(':root[data-theme=dark]')
const tokenHex = (name: string, dark = false): string => {
    const m =
        (dark ? tokens.slice(DARK_FROM) : tokens).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`)) ??
        tokens.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
    assert.ok(m, `${name} token exists${dark ? ' (dark)' : ''}`)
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
/** color-mix(in srgb, A p%, B) computed per channel. */
const mixRgb = (a: Rgb, b: Rgb, p: number): Rgb => ({
    r: Math.round((a.r * p + b.r * (100 - p)) / 100),
    g: Math.round((a.g * p + b.g * (100 - p)) / 100),
    b: Math.round((a.b * p + b.b * (100 - p)) / 100),
})

// ---- D1: counts agree or the stat is labelled as the unfiltered total ----
describe('M4-D1: claims stat label is distinct from the filtered count view', () => {
    const labelledDistinct = (source: string) => /All awaiting review/.test(source)
    it('pins the stat label "All awaiting review" (all pending+verified, unfiltered)', () => {
        assert.match(claimsPage, /<div class="stat-label">All awaiting review<\/div>/)
        assert.doesNotMatch(claimsPage, /<div class="stat-label">Pending review<\/div>/, 'the old ambiguous label must not read as the filtered Pending count')
        assert.strictEqual(labelledDistinct(claimsPage), true)
    })
    it('negative control: the pre-fix label fails the distinct-label check', () => {
        const fixture = '<div class="stat-label">Pending review</div>'
        assert.strictEqual(labelledDistinct(fixture), false, 'old label must not pass')
    })
})

// ---- D2: duration reads as words, tabular numerals ----
describe('M4-D2: median review time is spelled out with tabular numerals', () => {
    const durationBody = () => {
        const m = claimsPage.match(/function formatDuration[\s\S]*?\n    \}/)
        assert.ok(m, 'formatDuration exists')
        return m![0]
    }
    const spelledOut = (body: string) =>
        /days/.test(body) && /hours/.test(body) && /minutes/.test(body) &&
        !/`\$\{[^}]*\}d`/.test(body) && !/`\$\{[^}]*\}h`/.test(body) && !/`\$\{[^}]*\}m`/.test(body)
    it('pins "days"/"hours"/"minutes" words, never glued single letters', () => {
        assert.strictEqual(spelledOut(durationBody()), true, 'formatDuration spells the unit out')
    })
    it('pins tabular numerals on the median stat value', () => {
        assert.match(claimsPage, /class="stat-value stat-value--duration"[^>]*id="statMedian"/)
        assert.match(ruleBody(claimsPage, /\.stat-value--duration/), /font-variant-numeric:\s*tabular-nums/)
    })
    it('negative control: the pre-fix glued format fails', () => {
        const fixture = 'return `${(hours / 24).toFixed(1)}d`'
        assert.strictEqual(spelledOut(fixture), false, 'glued "25.0d" must not pass')
    })
})

// ---- D3: equal-width actions + danger Reject, claims + reviews ----
describe('M4-D3: Approve/Reject are equal-width and Reject is danger-toned', () => {
    const actionsCssOk = (source: string) =>
        /display:\s*flex/.test(ruleBody(source, /\.queue-actions(?![\w-])/)) &&
        /flex:\s*1\s+1\s+0/.test(ruleBody(source, /\.queue-actions \.control-button/))
    const dangerRule = (source: string) => ruleBody(source, /\.control-button\.is-danger(?![\w:-])/)

    it('claims: actions wrap in .queue-actions and Reject carries is-danger', () => {
        assert.match(claimsPage, /className = 'queue-actions'/)
        assert.match(claimsPage, /rejectBtn\.classList\.add\('is-danger'\)/)
        assert.match(claimsPage, /rejectBtn\.className = 'control-button'/, 'shared button class kept (existing queue pin)')
        assert.strictEqual(actionsCssOk(claimsPage), true, 'queue-actions flex + equal-flex buttons')
    })

    it('reviews: actions wrap in .queue-actions and Reject carries is-danger', () => {
        assert.match(reviewsPage, /className = 'queue-actions'/, 'both reviews + replies renderers wrap actions')
        assert.match(reviewsPage, /label === 'Reject'/, 'danger is keyed to the Reject button')
        assert.match(reviewsPage, /classList\.add\('is-danger'\)/)
        assert.match(reviewsPage, /button\.className = 'control-button'/, 'shared button class kept (existing queue pin)')
        assert.strictEqual(actionsCssOk(reviewsPage), true)
    })

    it('danger rule is token-derived: danger border, danger-mixed text and surface', () => {
        for (const [name, page] of [['claims', claimsPage], ['reviews', reviewsPage]] as const) {
            const body = dangerRule(page)
            assert.match(body, /border-color:\s*var\(--color-danger\)/, `${name} danger border`)
            assert.match(body, /color:\s*color-mix\(in srgb,\s*var\(--color-danger\)\s+\d+%/, `${name} danger-mixed text`)
            assert.match(body, /background:\s*color-mix\(in srgb,\s*var\(--color-danger\)\s+\d+%,\s*var\(--color-surface\)/, `${name} danger-tinted surface`)
        }
    })

    it('danger text clears 4.5:1 on its tinted surface in both themes', () => {
        const body = dangerRule(claimsPage)
        const textPct = Number(body.match(/color:\s*color-mix\(in srgb,\s*var\(--color-danger\)\s+(\d+)%/)?.[1])
        const bgPct = Number(body.match(/background:\s*color-mix\(in srgb,\s*var\(--color-danger\)\s+(\d+)%/)?.[1])
        assert.ok(Number.isFinite(textPct) && Number.isFinite(bgPct), 'both mix percentages are pinned in the rule')
        for (const dark of [false, true]) {
            const danger = hexRgb(tokenHex('--color-danger', dark))
            const text = hexRgb(tokenHex('--color-text', dark))
            const surface = hexRgb(tokenHex('--color-surface', dark))
            const fg = mixRgb(danger, text, textPct)
            const bg = mixRgb(danger, surface, bgPct)
            assert.ok(ratio(fg, bg) >= 4.5, `${dark ? 'dark' : 'light'} danger ratio ${ratio(fg, bg).toFixed(2)} >= 4.5`)
        }
    })

    it('negative control: plain --color-danger text on the light surface fails 4.5', () => {
        const danger = hexRgb(tokenHex('--color-danger', false))
        const surface = hexRgb(tokenHex('--color-surface', false))
        assert.ok(ratio(danger, surface) < 4.5, `pre-fix pair ${ratio(danger, surface).toFixed(2)} must not pass`)
    })
})

// ---- D4: submission host breaks only at dots, full host visible ----
describe('M4-D4: submission URL host is never mangled mid-word', () => {
    const dotBreaksOnly = (cssBody: string, page: string) =>
        /overflow-wrap:\s*normal/.test(cssBody) && !/anywhere/.test(cssBody) &&
        /createElement\('wbr'\)/.test(page) && /\.split\('\.'\)/.test(page)
    it('pins wbr-after-dot host rendering and a widened URL column', () => {
        assert.match(submissionsPage, /urlCell\.className = 'sub-url-cell'/)
        assert.match(submissionsPage, /<th class="sub-url-cell">URL<\/th>/)
        assert.match(ruleBody(submissionsCss, /\.sub-url-cell/), /min-width:/, 'URL column gets a floor width')
        assert.strictEqual(dotBreaksOnly(ruleBody(submissionsCss, /\.sub-url(?![\w-])/), submissionsPage), true)
        assert.match(submissionsPage, /createTextNode\('\.'\)/, 'the dot itself is rendered before each <wbr> (a bare <wbr> would drop it)')
    })
    it('negative control: the pre-fix overflow-wrap:anywhere rule fails', () => {
        const fixture = '.sub-url { overflow-wrap: anywhere; }'
        assert.strictEqual(dotBreaksOnly(ruleBody(fixture, /\.sub-url(?![\w-])/), submissionsPage), false, 'anywhere must not pass')
    })
})

// ---- D5: filter chips wrap-even (DELIBERATE R2-68 change, 13 Dec 2026) ----
// M4 pinned a repeat(3) grid (3+2). The step-6 re-score still flags the lone
// second-row cell as an orphan: row 2 fills only 2 of 3 cells. R2 choice is
// wrap-even: flex-wrap with flex-grow chips, so every row fills the full
// width and no empty cell exists. This pin replaces the M4 grid pin on
// purpose (same no-orphan intent, stronger geometry).
describe('M4-D5 (updated R2-68): submission filter chips wrap even, no orphan cell', () => {
    const chipsWrapEven = (css: string) => {
        const body = ruleBody(css, /\.status-filters/)
        const chip = ruleBody(css, /\.status-filter(?![\w:-])/)
        return /display:\s*flex/.test(body) && /flex-wrap:\s*wrap/.test(body) &&
            /flex:\s*1\s+1\s+(26%|28%|30%|0)/.test(chip) && /white-space:\s*nowrap/.test(chip)
    }
    it('pins flex-wrap rows whose chips grow to fill each row (wrap-even)', () => {
        assert.strictEqual(chipsWrapEven(submissionsCss), true)
    })
    it('negative controls: the M4 repeat(3) grid and the pre-M4 flex-wrap both fail', () => {
        const gridFixture = '.status-filters { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0.5rem; } .status-filter { padding: 0.5rem 1rem; }'
        assert.strictEqual(chipsWrapEven(gridFixture), false, 'M4 3+2 grid (orphan cell) must not pass')
        const flexFixture = '.status-filters { display: flex; flex-wrap: wrap; gap: 0.5rem; } .status-filter { padding: 0.5rem 1rem; }'
        assert.strictEqual(chipsWrapEven(flexFixture), false, 'natural-width wrap (orphan chip) must not pass')
    })
})

// ---- D6: comments empty copy names the active filter (+ minor panel) ----
describe('M4-D6: comments empty copy is filter-aware', () => {
    it('pins "No reported comments." for reported and "No hidden comments." for hidden', () => {
        assert.match(commentsPage, /status === 'reported'\s*\?\s*'No reported comments\.'/)
        assert.match(commentsPage, /'No hidden comments\.'/)
        assert.doesNotMatch(commentsPage, /waiting for a moderator/, 'copy that contradicts the Reported filter is gone')
    })
    it('default empty body (Reported is the default filter) says reported', () => {
        assert.match(commentsPage, /<p id="emptyBody">No reported comments\.<\/p>/)
    })
    it('minor included: the empty state renders as a standard token panel', () => {
        const body = ruleBody(commentsPage, /#emptyState/)
        assert.match(body, /background:\s*var\(--color-surface\)/)
        assert.match(body, /border:\s*1px solid var\(--color-border\)/)
    })
    it('negative control: the pre-fix copy fails the per-filter pin', () => {
        const fixture = "status === 'reported' ? 'No comments are waiting for a moderator.' : 'No hidden comments.'"
        assert.doesNotMatch(fixture, /No reported comments\./)
    })
})

// Joined from queue-r3.test.ts
;(() => {
/**
 * AUDIT-1213 step-6 final re-score, fix round 3 cluster C (SCR-68 only,
 * 13 Dec 2026; rescore2-partB.md SCR-68, 5/10 still <6):
 * - MAJOR truncation-by-design: site names ellipsised on one line and every
 *   tagline ended at the 2-line clamp (queue-r2 SCR-68b pinned that clamp;
 *   this round deliberately reverses it — the editor queue must show the
 *   deciding text whole, rows grow). queue-r2.test.ts 68b/68e carry matching
 *   deliberate updates.
 * - MAJOR default scope: the queue opened on All while the stat card counted
 *   Queued. Default must be the queued scope the stat counts (backend:
 *   routes/admin.ts exact-status filter + queued count; submit inserts
 *   status 'queued'), the same mechanism claims landed in R2 (awaiting) and
 *   reviews shows (pending).
 * - Minors: three stacked 44px action buttons per row with disabled states
 *   washed to near-invisible ghosts; a topic chip wrapping inside its pill; a
 *   long host wrapping after its dot mid-domain; Slot date and Created
 *   running together. Count+Refresh grouping (R2-68) is retained and pinned.
 * Source guards, house pattern (queue-r2/queue-rows style).
 */

const submissionsPage = readFileSync(new URL('./pages/submissions.astro', import.meta.url), 'utf8')
const submissionsCss = readFileSync(new URL('./styles/submissions.css', import.meta.url), 'utf8')

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`))
    return match?.[1] ?? ''
}

// ---- R3-68a: site name wraps whole, no ellipsis / one-line clamp ----
describe('R3-68: site name wraps whole (no ellipsis), tagline shows full', () => {
    const nameBody = ruleBody(submissionsCss, /\.sub-site-name/)
    const tagBody = ruleBody(submissionsCss, /\.sub-tagline/)

    it('pins name free of nowrap/ellipsis/line-clamp, wrapping by break-word', () => {
        assert.doesNotMatch(nameBody, /white-space:\s*nowrap/, 'name must not be forced to one line')
        assert.doesNotMatch(nameBody, /text-overflow:\s*ellipsis/, 'ellipsis hiding deciding text is the defect')
        assert.doesNotMatch(nameBody, /-webkit-line-clamp/, 'a clamp (even 2-line) hides the tail behind …')
        assert.match(nameBody, /overflow-wrap:\s*(break-word|anywhere)/, 'long names wrap inside the cell')
    })

    it('pins tagline free of the 2-line clamp, wrapping by break-word', () => {
        assert.doesNotMatch(tagBody, /-webkit-line-clamp/, 'pre-fix 2-line clamp must not pass')
        assert.doesNotMatch(tagBody, /text-overflow:\s*ellipsis/)
        assert.doesNotMatch(tagBody, /display:\s*-webkit-box/)
        assert.match(tagBody, /overflow-wrap:\s*(break-word|anywhere)/, 'row grows to show the full tagline')
    })

    it('keeps title attributes as a supplement only (full text already visible)', () => {
        assert.match(submissionsPage, /nameStrong\.title = sub\.name \|\| sub\.slug/)
        assert.match(submissionsPage, /tagline\.title = sub\.tagline/)
        assert.match(submissionsPage, /nameStrong\.className = 'sub-site-name'/)
        assert.match(submissionsPage, /tagline\.className = 'cell-sub sub-tagline'/)
    })

    it('negative control: the R2 clamp rules fail both checks', () => {
        const nameFixture = '.sub-site-name { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }'
        const tagFixture = '.cell-sub.sub-tagline { display: -webkit-box; -webkit-line-clamp: 2; overflow: hidden; }'
        assert.doesNotMatch(ruleBody(nameFixture, /\.sub-site-name/), /overflow-wrap/, 'R2 name rule must not pass')
        assert.match(ruleBody(tagFixture, /\.sub-tagline/), /-webkit-line-clamp/, 'fixture sanity: clamp present in fixture')
        assert.strictEqual(/display:\s*-webkit-box/.test(ruleBody(tagFixture, /\.sub-tagline/)), true, 'R2 tagline rule must not pass')
    })
})

// ---- R3-68b: default scope is queued, the scope the Queued stat counts ----
describe('R3-68: queue opens on the queued scope the stat counts', () => {
    const coherent = (source: string) =>
        /let currentStatus = 'queued'/.test(source) &&
        /data-status="queued" aria-pressed="true"/.test(source) &&
        /data-status="" aria-pressed="false"/.test(source) &&
        /countByStatus\('queued'\)/.test(source) &&
        /<div class="stat-label">Queued<\/div>/.test(source) &&
        /if \(currentStatus\) params\.set\('status', currentStatus\)/.test(source)

    it('pins default queued filter + pressed Queued chip + Queued stat on the same scope', () => {
        assert.strictEqual(coherent(submissionsPage), true, 'stat Queued count == default-view total by construction (status=queued)')
    })

    it('negative control: the pre-fix All-default page fails coherence', () => {
        const fixture = submissionsPage
            .replace("let currentStatus = 'queued'", "let currentStatus = ''")
            .replace('data-status="queued" aria-pressed="true"', 'data-status="queued" aria-pressed="false"')
            .replace('data-status="" aria-pressed="false"', 'data-status="" aria-pressed="true"')
        assert.strictEqual(coherent(fixture), false, 'All-default must not pass (table leads history, stat counts queued)')
    })
})

// ---- R3-68c: compact inline actions, disabled visible not ghost ----
describe('R3-68: actions are a compact 2-row inline grid; disabled stays readable', () => {
    const group = ruleBody(submissionsCss, /\.action-group/)
    const disabled = ruleBody(submissionsCss, /\.action-btn:disabled/)

    it('pins a two-column grid (Approve|Reject, Request changes spanning below)', () => {
        assert.match(group, /display:\s*grid/)
        assert.match(group, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/, 'compact inline pair, not the 3-high stack')
        assert.match(ruleBody(submissionsCss, /\.action-btn--changes(?![\w:-])/), /grid-column:\s*1\s*\/\s*-1/, 'Request changes spans the second row')
        assert.match(ruleBody(submissionsCss, /\.sub-actions-cell/), /min-width:/, 'actions column has a floor width')
    })

    it('pins DOM order matching the visual order (Approve, Reject, Request changes)', () => {
        const approve = submissionsPage.indexOf("makeActionButton('Approve'")
        const reject = submissionsPage.indexOf("makeActionButton('Reject'")
        const changes = submissionsPage.indexOf("makeActionButton('Request changes'")
        assert.ok(approve >= 0 && reject > approve && changes > reject, 'tab order follows the grid rows')
    })

    it('pins disabled buttons on the alt surface with muted text at full opacity', () => {
        assert.match(disabled, /background:\s*var\(--color-surface-alt\)/, 'disabled reads on a solid token surface, not a wash')
        assert.match(disabled, /color:\s*var\(--color-text-muted\)/, 'disabled label stays a dark token colour')
        assert.doesNotMatch(disabled, /opacity:\s*0\.[0-6]/, 'no ghost wash (pre-fix was opacity 0.5)')
    })

    it('negative controls: the R2 stack and the ghost disabled rule both fail', () => {
        const stackFixture = '.action-group { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.5rem; }'
        assert.doesNotMatch(ruleBody(stackFixture, /\.action-group/), /repeat\(2/, 'single-column stack must not pass')
        const ghostFixture = '.action-btn:disabled { opacity: 0.5; cursor: not-allowed; }'
        assert.match(ruleBody(ghostFixture, /\.action-btn:disabled/), /opacity:\s*0\.[0-6]/, 'fixture sanity: ghost opacity present')
    })
})

// ---- R3-68d: topic chips single-line pills ----
describe('R3-68: topic chips never wrap inside the pill', () => {
    it('pins nowrap on topic badges and a floor width on the topics cell', () => {
        const badge = submissionsCss.match(/\.sub-topics-cell \.interest-badge\s*\{([^}]*)\}/)
        assert.ok(badge, 'topics badge rule exists')
        assert.match(badge![1], /white-space:\s*nowrap/, 'multi-word topic stays on one line inside its pill')
        assert.match(ruleBody(submissionsCss, /\.sub-topics-cell/), /min-width:/, 'topics column floored for the longest chip')
    })

    it('negative control: a wrapping badge rule fails', () => {
        assert.doesNotMatch(ruleBody('.interest-badge { display: inline-block; }', /\.sub-topics-cell \.interest-badge/), /white-space:\s*nowrap/)
    })
})

// ---- R3-68e: URL host on one line; dot-break nodes retained as backstop ----
describe('R3-68: long hosts paint on one line (dots are the only break points)', () => {
    it('pins .sub-url nowrap + normal overflow-wrap and a widened URL column', () => {
        const body = ruleBody(submissionsCss, /\.sub-url(?![\w-])/)
        assert.match(body, /white-space:\s*nowrap/, 'host never wraps mid-domain on screen')
        assert.match(body, /overflow-wrap:\s*normal/)
        assert.doesNotMatch(body, /anywhere/, 'mid-label anywhere breaks stay banned')
        assert.match(ruleBody(submissionsCss, /\.sub-url-cell/), /min-width:\s*(11|11\.5|12)rem/, 'URL column widened so long hosts fit whole')
    })

    it('retains the wbr-after-dot rendering (backstop if a host outgrows the column)', () => {
        assert.match(submissionsPage, /createElement\('wbr'\)/)
        assert.match(submissionsPage, /\.split\('\.'\)/)
        assert.match(submissionsPage, /createTextNode\('\.'\)/)
    })

    it('negative control: the pre-fix wrapping URL rule fails the nowrap pin', () => {
        assert.doesNotMatch(ruleBody('.sub-url { overflow-wrap: anywhere; }', /\.sub-url(?![\w-])/), /white-space:\s*nowrap/)
    })
})

// ---- R3-68f: Slot date and Created separated by real padding ----
describe('R3-68: date columns carry separating inline padding', () => {
    it('pins .75rem inline padding on date cells (vs the .375rem table rhythm)', () => {
        const body = ruleBody(submissionsCss, /\.sub-date-cell/)
        assert.match(body, /padding-inline:\s*0\.75rem|padding-(left|right):\s*0\.75rem/, 'slot/created gap is double the cell rhythm')
        assert.match(body, /white-space:\s*nowrap/)
        assert.match(body, /font-variant-numeric:\s*tabular-nums/)
    })

    it('negative control: the R2 date rule (rhythm padding only) fails', () => {
        const fixture = '.sub-date-cell { white-space: nowrap; font-variant-numeric: tabular-nums; }'
        assert.doesNotMatch(ruleBody(fixture, /\.sub-date-cell/), /padding-inline:\s*0\.75rem|padding-(left|right):\s*0\.75rem/, 'run-together dates must not pass')
    })
})

// ---- R3-68g: count+Refresh grouping retained through the default change ----
describe('R3-68: result count stays grouped with Refresh', () => {
    it('pins the pill group (R2-68 retained) holding count then Refresh', () => {
        const m = submissionsPage.match(/<div class="control-actions queue-result-group">[\s\S]*?<\/div>/)
        assert.ok(m, 'grouped wrapper retained')
        assert.ok(m![0].indexOf('id="resultCount"') < m![0].indexOf('id="refreshBtn"'), 'count precedes Refresh inside the group')
        assert.match(ruleBody(submissionsCss, /\.queue-result-group(?![\w-])/), /border:\s*1px solid var\(--color-border\)/)
    })
})
})()

// Joined from queue-r2.test.ts
;(() => {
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

// ---- SCR-68b (DELIBERATE R3-68 reversal, 13 Dec 2026): name/tagline wrap
// WHOLE. The final re-score held SCR-68 at 5/10 for truncation-by-design:
// the R2 clamp below hid the deciding text on every row (full text only in
// title). R3 removes the clamp/ellipsis; rows grow. Full pins in
// queue-r3.test.ts (R3-68a); this block keeps the retained title/cell pins.
describe('R2-68 (updated R3-68): site name/tagline wrap whole, title as supplement', () => {
    it('pins no ellipsis/one-line clamp on the name, no 2-line clamp on the tagline', () => {
        const nameBody = ruleBody(submissionsCss, /\.sub-site-name/)
        assert.doesNotMatch(nameBody, /text-overflow:\s*ellipsis/, 'R2 ellipsis is the reversed defect')
        assert.doesNotMatch(nameBody, /white-space:\s*nowrap/)
        assert.match(nameBody, /overflow-wrap:\s*(break-word|anywhere)/)
        const tagBody = ruleBody(submissionsCss, /\.sub-tagline/)
        assert.doesNotMatch(tagBody, /-webkit-line-clamp/, 'R2 2-line clamp is the reversed defect')
        assert.match(tagBody, /overflow-wrap:\s*(break-word|anywhere)/)
        assert.match(ruleBody(submissionsCss, /\.sub-site-cell/), /min-width:/, 'site column gets a floor width')
    })

    it('pins title attributes carrying the full name + tagline, and cell classes', () => {
        assert.match(submissionsPage, /siteCell\.className = 'sub-site-cell'/)
        assert.match(submissionsPage, /nameStrong\.className = 'sub-site-name'/)
        assert.match(submissionsPage, /nameStrong\.title = sub\.name \|\| sub\.slug/)
        assert.match(submissionsPage, /tagline\.className = 'cell-sub sub-tagline'/)
        assert.match(submissionsPage, /tagline\.title = sub\.tagline/)
    })

    it('negative control: the R2 clamp rules fail the updated pins', () => {
        const nameFixture = '.sub-site-name { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }'
        assert.match(ruleBody(nameFixture, /\.sub-site-name/), /text-overflow:\s*ellipsis/, 'fixture sanity: R2 ellipsis present')
        const tagFixture = '.cell-sub.sub-tagline { display: -webkit-box; -webkit-line-clamp: 2; overflow: hidden; }'
        assert.match(ruleBody(tagFixture, /\.sub-tagline/), /-webkit-line-clamp:\s*2/, 'fixture sanity: R2 clamp present')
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

// ---- SCR-68e (DELIBERATE R3-68 reversal, 13 Dec 2026): compact 2-row grid.
// The R2 single-column stack made every row ~3×44px tall; the rescore flags
// it noisy. R3 pins the compact grid in queue-r3.test.ts (R3-68c); this block
// keeps the retained nowrap/44px/min-width pins and bans the stack again.
describe('R2-68 (updated R3-68): row actions are compact, nowrap, 44px targets', () => {
    it('pins .action-group as a 2-column grid with a spanning changes row', () => {
        const group = ruleBody(submissionsCss, /\.action-group/)
        assert.match(group, /display:\s*grid/)
        assert.match(group, /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/)
        assert.doesNotMatch(group, /grid-template-columns:\s*minmax\(0,\s*1fr\);/, 'single-column stack is the reversed defect')
        const btn = ruleBody(submissionsCss, /\.action-btn(?![\w:-])/)
        assert.match(btn, /white-space:\s*nowrap/)
        assert.match(btn, /min-height:\s*2\.75rem/, 'equal 44px targets, no 2-line wrap height')
        assert.match(ruleBody(submissionsCss, /\.sub-actions-cell/), /min-width:/, 'actions column has a floor width')
        assert.match(submissionsPage, /actionsCell\.className = 'sub-actions-cell'/)
    })

    it('negative control: the R2 single-column stack fails the updated pin', () => {
        const fixture = '.action-group { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.5rem; }'
        assert.doesNotMatch(ruleBody(fixture, /\.action-group/), /repeat\(2/, 'the tall stack must not pass')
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
})()

// Joined from queue-visuals.test.ts
;(() => {
/**
 * Admin queue visuals (judge rows J-1/J-9/J-4, 12 Dec 2026): the filter
 * <select> must fit its 0.95rem text in both themes (no half-height clip),
 * sit on a visible token surface in light as well as dark (no translucent
 * white vanishing on light), share one aligned row with the result count,
 * and Hide/Restore must be real ≥44px admin buttons (shared .control-button),
 * not browser-default boxes. Source guards over admin.css + comments.astro,
 * house pattern. The reviews page shares .filter-field/.result-count/
 * .control-button, so these pins also guard its identical benefit.
 */

const css = readFileSync(new URL('./styles/admin.css', import.meta.url), 'utf8')
const commentsPage = readFileSync(new URL('./pages/comments.astro', import.meta.url), 'utf8')
const reviewsPage = readFileSync(new URL('./pages/reviews.astro', import.meta.url), 'utf8')
const tokens = readFileSync(new URL('./styles/tokens.css', import.meta.url), 'utf8')

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`))
    return match?.[1] ?? ''
}

const selectBody = () => ruleBody(css, /\.filter-field select/)
const countBody = () => ruleBody(css, /\.result-count/)
const buttonBody = () => ruleBody(css, /\.control-button/)

const hasSelectSizing = (body: string) =>
    /min-height:\s*3rem/.test(body) && /line-height:\s*1\.4/.test(body)

describe('J-1: the closed filter select fits its text on a visible surface', () => {
    it('pins min-height + line-height fitting the 0.95rem text', () => {
        assert.strictEqual(hasSelectSizing(selectBody()), true, 'select rule carries min-height 3rem + line-height 1.4')
    })

    it('uses token surface/border, never translucent white that vanishes on light', () => {
        assert.match(selectBody(), /background:\s*var\(--color-surface\)/)
        assert.match(selectBody(), /border:\s*1px solid var\(--color-border\)/)
        assert.doesNotMatch(selectBody(), /rgba\(255,\s*255,\s*255/, 'no white-alpha surface remains on the select')
    })

    it('negative control: the pre-fix select block fails the same sizing check', () => {
        const fixture = `.filter-field select {
  width: 100%;
  padding: 0.75rem 1rem;
  border: 1px solid rgba(255, 255, 255, 0.15);
  background: rgba(255, 255, 255, 0.06);
  appearance: none;
}`
        assert.strictEqual(hasSelectSizing(fixture), false, 'the old clipped block must not pass')
        assert.doesNotMatch(fixture, /var\(--color-surface\)/)
    })
})

describe('J-9: the filter row aligns the count with the control', () => {
    it('pins result-count line-height + bottom padding matching the select text line', () => {
        assert.match(countBody(), /line-height:\s*1\.4/)
        assert.match(countBody(), /padding-bottom:\s*1\.5rem/)
    })
})

describe('J-4: Hide/Restore are real shared admin buttons', () => {
    it('pins .control-button at a ≥44px target with a focus-visible ring', () => {
        assert.match(buttonBody(), /min-height:\s*2\.75rem/)
        assert.match(css, /\.control-button:focus-visible\s*\{/)
    })

    it('the comments queue applies .control-button to its action buttons', () => {
        assert.match(commentsPage, /button\.className = 'control-button'/)
    })

    it('the reviews queue applies .control-button to Approve/Reject (FSA-04c)', () => {
        assert.match(reviewsPage, /button\.className = 'control-button'/, 'reviews actionButton carries the shared class')
    })

    it('negative control: an unstyled action button fails the class pin (FSA-04c)', () => {
        const fixture = `function actionButton(label) { const b = document.createElement('button'); b.type = 'button'; return b }`
        assert.doesNotMatch(fixture, /button\.className = 'control-button'|b\.className = 'control-button'/, 'the pre-fix reviews button must not pass')
    })
})

// FSA-04c carry-out (contrast review §6.1), updated for AUDIT-1213 B6: the
// shared button's light text was accent-200 (#56e4d5) on a pale teal gradient
// wash — computed 1.26–1.45:1. B6 gives .control-button the same solid token
// surface as every content card (var(--color-surface), hover --color-surface-alt,
// text --color-text), so no light-only override remains and the text clears
// 4.5:1 on the surface it actually sits on, both themes. Token-pair calc
// mirroring frontend contrast-tokens.test.ts.
type Rgb = { r: number; g: number; b: number }
const hexRgb = (hex: string): Rgb => ({
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
})
const tokenHex = (name: string, after = 0): string => {
    const m = tokens.slice(after).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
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
const DARK_FROM = tokens.indexOf('[data-theme=dark]')
const tokenHexDark = (name: string): string => {
    const m =
        tokens.slice(DARK_FROM).match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`)) ??
        tokens.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))
    assert.ok(m, `${name} token exists (dark or root fallback)`)
    return m![1]
}
// Solid surfaces the button actually sits on: base + hover, per theme.
const SURFACES = ['--color-surface', '--color-surface-alt'] as const
const worstSolidRatio = (text: Rgb, dark: boolean): number =>
    Math.min(...SURFACES.map((s) => ratio(text, hexRgb(dark ? tokenHexDark(s) : tokenHex(s)))))

describe('FSA-04c: .control-button text clears 4.5:1 in both themes', () => {
    const baseToken = (): string => {
        const m = buttonBody().match(/color:\s*var\((--[\w-]+)\)/)
        assert.ok(m, '.control-button declares a token text colour')
        return m![1]
    }

    it('pins the solid surface treatment with no light-only text override', () => {
        assert.match(buttonBody(), /background:\s*var\(--color-surface\)/)
        assert.doesNotMatch(css, /:root:not\(\[data-theme=dark\]\) \.control-button/, 'one treatment both themes: no light-only override')
    })

    it('light text clears 4.5 on the solid surface incl. hover surface', () => {
        const text = hexRgb(tokenHex(baseToken()))
        assert.ok(worstSolidRatio(text, false) >= 4.5, `worst light ratio ${worstSolidRatio(text, false).toFixed(2)} >= 4.5`)
    })

    it('dark text clears 4.5 on the dark solid surface incl. hover surface', () => {
        const text = hexRgb(tokenHexDark(baseToken()))
        assert.ok(worstSolidRatio(text, true) >= 4.5, `worst dark ratio ${worstSolidRatio(text, true).toFixed(2)} >= 4.5`)
    })

    it('negative control: the pre-fix accent-200-on-light pair fails the same computation', () => {
        const pale = hexRgb(tokenHex('--color-accent-200'))
        assert.ok(worstSolidRatio(pale, false) < 4.5, 'accent-200 on the light surface must not pass')
    })
})

// Maker-replies review should-fix 2: the "Nothing here" empty state keyed on
// pending reviews only, contradicting pending maker replies beside it (frame
// 03). Source pin (house pattern): the empty branch must require BOTH lists
// empty, so a replies-only queue shows the reply table with no empty state.
describe('maker-replies: reviews empty state accounts for pending replies', () => {
    const guardsBothLists = (source: string) => /rows\.length === 0\s*&&\s*replyRows\.length === 0/.test(source)

    it('pins the empty state on reviews AND replies both being empty', () => {
        assert.strictEqual(guardsBothLists(reviewsPage), true, 'empty branch checks replyRows too')
    })

    it('negative control: the pre-fix reviews-only branch fails the same check', () => {
        const fixture = `if (rows.length === 0) { emptyState.style.display = 'block'; return; }`
        assert.strictEqual(guardsBothLists(fixture), false, 'reviews-only guard must not pass')
    })
})
})()
