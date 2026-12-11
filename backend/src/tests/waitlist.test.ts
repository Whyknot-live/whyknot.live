import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'

describe('POST /api/waitlist constant-time position lookup', () => {
    it('uses estimatedDocumentCount() instead of unfiltered countDocuments() (source guard)', () => {
        const src = readFileSync(new URL('../routes/waitlist.ts', import.meta.url), 'utf8')
        assert.ok(
            src.includes(".collection('waitlist').estimatedDocumentCount()"),
            'waitlist route must compute position with estimatedDocumentCount()'
        )
        assert.ok(
            !src.includes('countDocuments('),
            'waitlist route must not scan the collection with countDocuments()'
        )
    })
})
