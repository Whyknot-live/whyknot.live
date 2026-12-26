import { describe, it } from 'bun:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('./SubmitForm.astro', import.meta.url), 'utf8')

function focusesEachNewLegend(src: string): boolean {
    const legends = [...src.matchAll(/<legend\b[^>]*>/g)]
    return (
        legends.length === 3 &&
        legends.every((match) => /tabindex="-1"/.test(match[0])) &&
        /function showStep\(n, moveFocus = true\)[\s\S]*?querySelector\('legend'\)\?\.focus\(\{ preventScroll: true \}\)/.test(src) &&
        src.includes('showStep(1, false)')
    )
}

describe('SubmitForm accessible steps and actions', () => {
    it('moves focus to the new legend after forward and back steps without scrolling', () => {
        assert.strictEqual(focusesEachNewLegend(source), true)
        assert.strictEqual(focusesEachNewLegend(source.replace('.focus({ preventScroll: true })', '.focus()')), false)
    })

    it('announces errors and associates and focuses each invalid field', () => {
        const errors = [...source.matchAll(/<p class="form-note" data-form-error[^>]*>/g)]
        assert.strictEqual(errors.length, 3)
        for (const match of errors) {
            assert.match(match[0], /role="alert"/)
            assert.match(match[0], /id="submit-(?:url|details|slot)-error"/)
        }
        assert.match(source, /field\.setAttribute\('aria-invalid', 'true'\)/)
        assert.match(source, /field\.setAttribute\('aria-describedby', box\.id\)/)
        assert.match(source, /field\.focus\(\{ preventScroll: true \}\)/)
        for (const call of [
            "showStepError(2, 'Give your product a name.', nameInput)",
            "showStepError(2, 'Tagline is required and must be 60 characters or fewer.', taglineInput)",
            "showStepError(2, 'Add your maker handle so voters know who built this.', handleInput)",
            "showStepError(2, 'A handle uses letters, numbers, - or _ only.', handleInput)"
        ]) {
            assert.ok(source.includes(call), call)
        }
        assert.strictEqual((source.match(/showStepError\(1, 'Paste your product URL first\.', urlInput\)/g) ?? []).length, 2)
    })

    it('reads the primary Continue before the quiet Preview', () => {
        const step = source.slice(source.indexOf('data-step-panel="1"'), source.indexOf('data-step-panel="2"'))
        const continueAt = step.indexOf('<button type="button" class="btn" data-next-step>Continue</button>')
        const previewAt = step.indexOf('<button type="button" class="btn btn-ghost" id="submit-preview-btn">Preview</button>')
        assert.ok(continueAt >= 0 && previewAt > continueAt)
        assert.doesNotMatch(step, /class="btn btn-primary" id="submit-preview-btn"/)
    })
})
