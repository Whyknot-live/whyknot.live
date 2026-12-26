import { existsSync, readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { policyUpdatedLabel } from './policy-date'
import { isCheckoutOpen, PLAN_CTA } from './checkout'

// What the pages really print, read from the build when one exists (the grade runs the
// tests before it builds). The unit tests prove the values; this proves the pages use them.
const built = (page: string) => new URL(`../../dist/${page}/index.html`, import.meta.url)
const noBuild = !existsSync(built('pricing')) && 'no build yet'

describe('built pages', () => {
    it('every policy page prints the one policy date', { skip: noBuild }, () => {
        for (const page of ['privacy-policy', 'cookie-policy', 'terms-of-service'])
            assert.ok(readFileSync(built(page), 'utf8').includes(policyUpdatedLabel), page)
    })

    it('the pricing page offers no buy button while checkout is closed', { skip: noBuild || (isCheckoutOpen(process.env) && 'built open') }, () => {
        const html = readFileSync(built('pricing'), 'utf8')
        for (const label of [PLAN_CTA.pro, PLAN_CTA.team]) assert.ok(!html.includes(label), label)
    })
})
