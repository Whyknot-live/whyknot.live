/**
 * AUDIT-1213 B3/M7 form-step guards (claim SCR-22, submit SCR-35).
 *
 * Source pins, house pattern:
 * - Step indicators carry ONE numbering: manual numbers in the <li> text and
 *   list-style:none on the list (native <ol> markers off), with a flex gap.
 *   Before: native decimal markers PLUS manual "1 ·" text, 40px native
 *   indent — "1. 1·Profile2. 2·Method3…".
 * - Step fieldsets are borderless styled steps (.form-step reset in
 *   forms.css), not the native 2px-groove fieldset box with the legend
 *   straddling the border. Before: no reset anywhere (computed probe:
 *   border 2px groove, padding 5.6px 12px 10px, min-width min-content).
 * - Fields span the step: .form-group inside a step drops the tokens.css
 *   600px cap, .form-input stays width:100%. Before: inputs computed 600px
 *   inside a ~930px fieldset ("short pill half-row").
 * - Submit step-1 actions share one .cluster row (Preview + Continue
 *   gapped). Before: two stacked clusters touching with no gap.
 *
 * Behaviour is untouched: ids, data-next/data-prev wiring and handler
 * names are pinned too, so the visual fix cannot silently drop a step.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const claimSrc = readFileSync(new URL('../components/ClaimForm.astro', import.meta.url), 'utf8')
const submitSrc = readFileSync(new URL('../components/SubmitForm.astro', import.meta.url), 'utf8')
const formsCss = readFileSync(new URL('../styles/components/forms.css', import.meta.url), 'utf8')
const tokensCss = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8')

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))

interface CssRule { selectors: string[]; body: string }

function rulesOf(css: string): CssRule[] {
    const rules: CssRule[] = []
    for (const match of stripComments(css).matchAll(/([^{}]+)\{([^}]*)\}/g)) {
        const selectorText = (match[1].split(';').pop() ?? '').trim()
        const selectors = selectorText.split(',').map((s) => s.trim()).filter(Boolean)
        if (selectors.length > 0) rules.push({ selectors, body: match[2] })
    }
    return rules
}

/** Bodies of rules carrying exactly `selector` (one comma item). */
function bodiesFor(cssTexts: string[], selector: string): string[] {
    return cssTexts.flatMap((css) => rulesOf(css).filter((r) => r.selectors.includes(selector)).map((r) => r.body))
}

/** Class selectors (`.foo`) named by a tag's class attribute. */
function classSelectors(attrs: string): string[] {
    const fromAttr = (attrs.match(/class="([^"]*)"/)?.[1] ?? '').split(/\s+/).filter(Boolean).map((c) => `.${c}`)
    return [...new Set([...fromAttr, ...(attrs.match(/\.[\w-]+/g) ?? [])])]
}

/** True when some rule for one of the tag's classes kills native markers. */
function hasListReset(cssTexts: string[], attrs: string): boolean {
    const bodies = classSelectors(attrs).flatMap((c) => bodiesFor(cssTexts, c))
    return bodies.some((b) => /list-style(-type)?:\s*none\b/.test(b))
}

/** Gap from the step list itself or the shared .cluster row it carries. */
function stepGap(cssTexts: string[], attrs: string): string | null {
    const classes = classSelectors(attrs)
    for (const cls of classes) {
        for (const body of bodiesFor(cssTexts, cls)) {
            const gap = body.match(/(?:^|[;\s])gap:\s*([^;]+)/)?.[1]?.trim()
            if (gap) return gap
        }
    }
    return null
}

function olBlock(src: string, marker: string): string {
    const idx = src.indexOf(marker)
    assert.ok(idx >= 0, `${marker} must exist in source`)
    const open = src.lastIndexOf('<ol', idx)
    const close = src.indexOf('</ol>', idx)
    assert.ok(open >= 0 && close > open, `${marker} must sit in an <ol>`)
    return src.slice(open, close + '</ol>'.length)
}

function olAttrs(block: string): string {
    return block.match(/<ol\b[^>]*>/)?.[0] ?? ''
}

function fieldsetTags(src: string): string[] {
    return [...src.matchAll(/<fieldset\b[^>]*>/g)].map((m) => m[0])
}

function hasStepReset(cssTexts: string[], tag: string): boolean {
    if (!/class="[^"]*\bform-step\b[^"]*"/.test(tag)) return false
    return bodiesFor(cssTexts, '.form-step').some(
        (b) => /border:\s*(0|none)\b/.test(b) && /margin:\s*0\b/.test(b) && /padding:\s*0\b/.test(b) && /min-width:\s*0\b/.test(b),
    )
}

function clustersOf(src: string): string[] {
    return [...src.matchAll(/<div class="cluster"[^>]*>([\s\S]*?)<\/div>/g)].map((m) => m[1])
}

function shareCluster(src: string, a: string, b: string): boolean {
    return clustersOf(src).some((inner) => inner.includes(a) && inner.includes(b))
}

const CSS = [formsCss, tokensCss]

describe('B3: step indicators render a single numbering', () => {
    it('claim: manual numbers only, native markers off, gapped row', () => {
        const block = olBlock(claimSrc, 'data-claim-progress')
        const lis = [...block.matchAll(/<li\b[^>]*>([^<]*)<\/li>/g)].map((m) => m[1].trim())
        assert.strictEqual(lis.length, 4, 'claim keeps its 4 steps')
        assert.ok(lis.every((t) => /^\d+ · /.test(t)), `manual numbers kept: ${lis.join(' | ')}`)
        assert.ok(hasListReset(CSS, olAttrs(block)), 'claim progress list must set list-style:none (one numbering)')
        assert.ok(stepGap(CSS, olAttrs(block)), 'claim progress list must carry a gap (cluster or steps rule)')
    })

    it('submit: manual numbers only, native markers off, gapped row', () => {
        const block = olBlock(submitSrc, 'data-step-dot')
        const lis = [...block.matchAll(/<li\b[^>]*>([^<]*)<\/li>/g)].map((m) => m[1].trim())
        assert.strictEqual(lis.length, 3, 'submit keeps its 3 steps')
        assert.ok(lis.every((t) => /^\d+ · /.test(t)), `manual numbers added once: ${lis.join(' | ')}`)
        assert.ok(hasListReset(CSS, olAttrs(block)), 'submit steps list must set list-style:none')
        assert.ok(stepGap(CSS, olAttrs(block)), 'submit steps list must carry a gap')
    })

    it('negative control: the pre-fix claim list (markers + manual numbers) fails', () => {
        const fixture = '<ol class="cluster" data-claim-progress><li>1 · Profile</li><li>2 · Method</li></ol>'
        assert.ok(!hasListReset(['.cluster { display:flex; gap:.75rem; }'], olAttrs(fixture)), 'old list has no marker reset')
        assert.strictEqual(stepGap(['.cluster { display:flex; gap:.75rem; }'], olAttrs(fixture)), '.75rem', 'gap alone was never the whole defect')
    })
})

describe('B3: step fieldsets are borderless styled steps, fields full width', () => {
    it('claim: every fieldset is a borderless .form-step', () => {
        const tags = fieldsetTags(claimSrc)
        assert.strictEqual(tags.length, 4, 'claim keeps 4 fieldset steps')
        for (const tag of tags) assert.ok(hasStepReset(CSS, tag), `borderless step reset for ${tag}`)
        assert.ok(bodiesFor(CSS, '.form-step legend').length > 0, 'legend styled as a step heading, not straddling a border')
    })

    it('submit: every fieldset is a borderless .form-step', () => {
        const tags = fieldsetTags(submitSrc)
        assert.strictEqual(tags.length, 3, 'submit keeps 3 fieldset steps')
        for (const tag of tags) assert.ok(hasStepReset(CSS, tag), `borderless step reset for ${tag}`)
    })

    it('fields inside a step span the step (no 600px cap), inputs width:100%', () => {
        const groupBodies = bodiesFor(CSS, '.form-step .form-group')
        assert.ok(groupBodies.some((b) => /max-width:\s*none\b/.test(b)), '.form-step .form-group must drop the 600px cap')
        assert.ok(bodiesFor([formsCss], '.form-input').some((b) => /width:\s*100%/.test(b)), '.form-input stays width:100%')
    })

    it('negative controls: native fieldset and capped group fail the same checks', () => {
        assert.ok(!hasStepReset(['.x{color:red}'], '<fieldset data-step="1">'), 'bare fieldset has no step class/reset')
        assert.ok(!bodiesFor(['.form-group{max-width:600px}'], '.form-step .form-group').some((b) => /max-width:\s*none\b/.test(b)))
    })
})

describe('B3: submit step-1 actions are gapped in one row', () => {
    it('Preview and Continue share one .cluster', () => {
        assert.ok(shareCluster(submitSrc, 'id="submit-preview-btn"', 'data-next-step'), 'Preview + Continue must share a gapped cluster')
    })

    it('negative control: the pre-fix stacked clusters fail', () => {
        const fixture = '<div class="cluster"><button id="submit-preview-btn">Preview</button></div><div class="cluster"><button data-next-step>Continue</button></div>'
        assert.ok(!shareCluster(fixture, 'id="submit-preview-btn"', 'data-next-step'))
    })
})

describe('B3: /submit stage labels do not wrap at wide widths', () => {
    it('stage index and name stay on one line (min-width 700px page style)', () => {
        const pageSrc = readFileSync(new URL('../pages/submit/index.astro', import.meta.url), 'utf8')
        const style = pageSrc.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? ''
        assert.ok(/@media \(min-width:\s*700px\)/.test(style), 'wide-width media gate present')
        assert.ok(/\.scan-step \.step-index[^{]*\{[^}]*white-space:\s*nowrap/.test(style), 'stage index nowrap')
        assert.ok(/\.scan-step h3[^{]*\{[^}]*white-space:\s*nowrap/.test(style), 'stage name nowrap')
    })
})

describe('B3: form behaviour wiring unchanged', () => {
    it('claim ids and step wiring stay', () => {
        for (const pin of ['id="claim-form"', 'id="claim-handle"', 'id="claim-domain"', 'id="claim-email"', 'id="claim-start-btn"', 'id="claim-check-btn"', 'data-next="2"', 'data-next="3"', 'data-prev="1"', 'data-prev="2"', 'data-prev="3"']) {
            assert.ok(claimSrc.includes(pin), `claim pin missing: ${pin}`)
        }
    })

    it('submit ids and step wiring stay', () => {
        for (const pin of ['id="submit-form"', 'id="submit-url"', 'id="submit-preview-btn"', 'id="submit-name"', 'id="submit-tagline"', 'id="submit-topics"', 'id="submit-handle"', 'id="submit-story"', 'id="submit-final-btn"', 'data-next-step', 'data-prev-step']) {
            assert.ok(submitSrc.includes(pin), `submit pin missing: ${pin}`)
        }
    })
})

describe('claim error is readable: in the card, in the flow, brought on screen', () => {
    const inForm = (src: string) => {
        const form = src.slice(src.indexOf('<form id="claim-form"'), src.indexOf('</form>'))
        return form.includes('id="claim-error"')
    }

    it('the error box sits inside the form card', () => {
        assert.ok(inForm(claimSrc), '#claim-error must be inside #claim-form')
    })

    it('every show of the error scrolls it into view', () => {
        const shows = [...claimSrc.matchAll(/errorBox\?\.classList\.add\('show'\)/g)]
        assert.strictEqual(shows.length, 1, 'one place shows the error')
        assert.ok(/errorBox\?\.classList\.add\('show'\);\s*errorBox\?\.scrollIntoView\?\.\(\{ block: 'nearest' \}\)/.test(claimSrc))
    })

    it('negative control: a box after the form fails', () => {
        assert.ok(!inForm('<form id="claim-form"></form><div id="claim-error"></div>'))
    })
})

describe('form messages never float: they take room where they are and are brought on screen', () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

    it('no shared message rule takes the box out of the flow', () => {
        for (const selector of ['.form-success', '.form-error']) {
            const floating = bodiesFor([tokensCss, formsCss], selector).filter((b) => /position:\s*(absolute|fixed)\b/.test(b))
            assert.deepStrictEqual(floating, [], `${selector} must stay in the flow`)
        }
    })

    it('every page that shows one scrolls it into view', () => {
        const scroll = /\.classList\.add\('show'\)[;\s]*[\w?.]*scrollIntoView\?\.\(\{ block: 'nearest' \}\)/g
        for (const [path, shows] of [['../components/ClaimForm.astro', 2], ['../components/Waitlist.astro', 2], ['../components/NewsletterSubscribe.astro', 1]] as const) {
            assert.strictEqual([...read(path).matchAll(scroll)].length, shows, path)
        }
    })

    it('the claim success message sits inside the form card', () => {
        const form = claimSrc.slice(claimSrc.indexOf('<form id="claim-form"'), claimSrc.indexOf('</form>'))
        assert.ok(form.includes('id="claim-success"'))
    })
})
