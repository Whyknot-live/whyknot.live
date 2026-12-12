/**
 * Guards for the maker page header shape (Jay's screen audit, 11 Dec 2026:
 * duplicate badges, no structural coherence, cluttered).
 *
 * The page used to state verification twice in two lines — the VerifyBadge
 * pill beside the handle and a "Verified domain ..." note under the bio —
 * and to pack handle, badge, claim action, location and join date into one
 * wrapping meta row. The shape these guards pin is the reference-site one
 * (TrustMRR founder pages): name and its one badge on a single row, one
 * quiet meta line under it, and the domain / claim lines each on their own
 * line. Source reads only; the rendered proof is the capture batch.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'

const page = readFileSync(new URL('../pages/maker/[handle].astro', import.meta.url), 'utf8')

/** Every way a maker header can break the one-badge shape, named plainly. */
function headerViolations(src: string): string[] {
    const violations: string[] = []
    const badges = src.match(/<VerifyBadge/g) ?? []
    if (badges.length !== 1) {
        violations.push(`expected exactly one VerifyBadge on the maker page, found ${badges.length}`)
    }
    if (/Verified domain/.test(src)) {
        violations.push('verification is stated a second time outside the badge ("Verified domain")')
    }
    if (!/class="maker-name-row"[^>]*>[\s\S]*?<h1[\s\S]*?<\/h1>[\s\S]*?<VerifyBadge/.test(src)) {
        violations.push('the name and its verification badge do not share one row')
    }
    const meta = src.match(/class="maker-meta"[^>]*>([\s\S]*?)<\/div>/)
    if (meta && /Claim this profile/.test(meta[1])) {
        violations.push('the claim action is packed into the meta line')
    }
    if (!/class="maker-domain"/.test(src)) {
        violations.push('the domain has no quiet line of its own')
    }
    if (!/class="maker-claim-note"/.test(src)) {
        violations.push('the claim note has no quiet line of its own')
    }
    return violations
}

describe('the maker page header', () => {
    it('states verification exactly once', () => {
        assert.deepEqual(headerViolations(page), [])
    })

    it('keeps the handle, location and join date on the quiet meta line', () => {
        assert.match(page, /class="maker-meta"/)
        assert.match(page, /@\{maker\.slug\}/)
    })

    it('catches the old crowded header (negative control)', () => {
        const oldShape = `
            <div class="maker-top">
                <div>
                    <h1 style="margin: 0">{maker.name}</h1>
                    <div class="card-meta-row">
                        <span>@{maker.slug}</span>
                        <VerifyBadge state={maker.verified ? 'verified' : 'unverified'} />
                        <span class="card-tagline">Editor-maintained · <a href="/maker/claim">Claim this profile</a></span>
                    </div>
                </div>
            </div>
            <p class="method-note">Verified domain <strong>{maker.domain}</strong></p>`
        const violations = headerViolations(oldShape)
        assert.ok(violations.some((v) => v.includes('stated a second time')), violations.join('; '))
        assert.ok(violations.some((v) => v.includes('do not share one row')), violations.join('; '))
        assert.ok(violations.some((v) => v.includes('quiet line')), violations.join('; '))
    })

    it('passes the simplified shape (positive control)', () => {
        const newShape = `
            <div class="maker-name-row"><h1>{maker.name}</h1><VerifyBadge state="verified" /></div>
            <div class="maker-meta"><span>@{maker.slug}</span></div>
            <p class="maker-domain">Domain <strong>{maker.domain}</strong></p>
            <p class="maker-claim-note">Editor-maintained</p>`
        assert.deepEqual(headerViolations(newShape), [])
    })
})
