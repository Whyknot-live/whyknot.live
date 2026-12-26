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
