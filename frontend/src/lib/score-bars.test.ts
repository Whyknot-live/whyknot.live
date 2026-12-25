import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const component = readFileSync(new URL('../components/ScoreBars.astro', import.meta.url), 'utf8')

describe('score bar meter semantics', () => {
    it('names the numeric track and exposes the unchanged value on its 0–100 scale', () => {
        const numericTrack = component.match(/<div\s+class="score-bar-track"[^>]*>/)
        assert.ok(numericTrack, 'expected the painted track in the measured branch')
        assert.match(numericTrack[0], /\brole="meter"/)
        assert.match(numericTrack[0], /\baria-label=\{row\.name\}/)
        assert.match(numericTrack[0], /\baria-valuemin="0"/)
        assert.match(numericTrack[0], /\baria-valuemax="100"/)
        assert.match(numericTrack[0], /\baria-valuenow=\{row\.value\}/)
    })

    it('does not expose awaiting scan as a numeric meter', () => {
        const unknownBranch = component.match(/row\.value === null\s*\?\s*\(([\s\S]*?)\)\s*:\s*\(/)?.[1]
        assert.ok(unknownBranch)
        assert.match(unknownBranch, /Awaiting scan/)
        assert.doesNotMatch(unknownBranch, /role="meter"|aria-valuenow|score-bar-track/)
    })
})
