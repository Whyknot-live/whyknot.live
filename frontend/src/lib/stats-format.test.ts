import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { formatCount, readAtLabel } from './stats-format'

describe('formatCount', () => {
    it('groups a count the same way for every reader', () => {
        // One locale, not the reader's: two screenshots of one page must show the same digits.
        assert.strictEqual(formatCount(1204), '1,204')
        assert.strictEqual(formatCount(0), '0')
        assert.strictEqual(formatCount(12), '12')
    })

    it('never shortens a count into a claim it cannot support', () => {
        // "1.2k" is not a count. The number is either exact or it is a dash.
        assert.strictEqual(formatCount(1234).includes('k'), false)
        assert.strictEqual(formatCount(1234567), '12,34,567')
    })

    it('refuses a value that is not a real count', () => {
        for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1, -0.5]) {
            assert.strictEqual(formatCount(bad), '—', `expected a dash for ${bad}`)
        }
    })

    it('does not round a fractional value into a whole count silently', () => {
        assert.strictEqual(formatCount(3.9), '3')
    })
})

describe('readAtLabel', () => {
    const now = new Date('2026-12-04T18:00:00.000Z')

    it('says "today" for a read from the same UTC day', () => {
        assert.strictEqual(readAtLabel('2026-12-04T09:15:00.000Z', now), 'Counted today.')
    })

    it('shows the date when the read is from an earlier day', () => {
        // A build three days old must not read as today's number.
        assert.strictEqual(readAtLabel('2026-12-01T09:15:00.000Z', now), 'Counted on 2026-12-01.')
    })

    it('falls back to a plain sentence when the timestamp is missing or unparseable', () => {
        assert.strictEqual(readAtLabel(undefined, now), 'Counted just now.')
        assert.strictEqual(readAtLabel('not-a-date', now), 'Counted just now.')
    })
})

describe('the page reads its numbers from the API, never from the build', () => {
    const page = readFileSync(new URL('../pages/stats.astro', import.meta.url), 'utf8')

    it('fetches /stats with no cache, so a stale page cannot pass as current', () => {
        assert.match(page, /\/stats`/)
        assert.match(page, /cache: 'no-store'/)
    })

    it('never falls back to zeros when the read fails', () => {
        // Zero is a real reading on a fresh store; showing it after a failure would be a lie.
        const catchBlock = page.slice(page.indexOf('} catch {'))
        assert.strictEqual(/formatCount\(\s*0\s*\)/.test(catchBlock), false)
        // The failure path unhides the error paragraph, declared once in the markup. Asserted as
        // the unhide plus the declaration rather than the bare id inside the catch, so this bites
        // on the behaviour and not on where the string happens to sit.
        assert.match(page, /id="stats-error"/)
        assert.match(catchBlock, /error\.hidden\s*=\s*false/)
    })
})
