/**
 * F10 (ASK-CHURNER) paid-placement wording + dead icon-class absence.
 *
 * Exact churner sentence: "Paid placement. Above the board, never ranked:
 * it cannot change scores, ranks or badges."
 *
 * It goes RED if:
 *   - the banned "outside the ranked grid" phrasing appears in user-facing
 *     (comment-stripped) BoostSlot or sponsor strings;
 *   - the exact sentence is missing from BoostSlot's card-tagline;
 *   - the money-bar tail ("it cannot change scores, ranks or badges")
 *     disappears from a place that carried it;
 *   - the dead icon rule reappears in tokens.css.
 *
 * Banned strings are built by joining parts so this guard file itself
 * does not trip a naive repo-wide grep for them.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8')

/** Source minus comments, house style (sponsored-separation.test.ts). */
const withoutComments = (source: string) =>
    source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '')

const BANNED_PHRASE = ['outside', 'the', 'ranked', 'grid'].join(' ')
const BANNED_RE = new RegExp(BANNED_PHRASE, 'i')
const DEAD_CLASS = ['card', 'icon'].join('-')
const DEAD_RE = new RegExp(`\\.${DEAD_CLASS}\\b`)

const EXACT = 'Paid placement. Above the board, never ranked: it cannot change scores, ranks or badges.'
const MONEY_TAIL = 'it cannot change scores, ranks or badges'

function assertNoBanned(text: string, label: string): void {
    assert.doesNotMatch(text, BANNED_RE, `${label} carries the banned placement phrasing: ${BANNED_PHRASE}`)
}

function assertNoDeadClass(css: string, label: string): void {
    assert.doesNotMatch(css, DEAD_RE, `${label} defines the dead .${DEAD_CLASS} rule again`)
}

const boostSlot = withoutComments(read('../components/BoostSlot.astro'))
const sponsor = withoutComments(read('../pages/sponsor/index.astro'))
const tokensCss = withoutComments(read('../styles/tokens.css'))
const legacyCss = withoutComments(read('../styles/legacy.css'))

describe('F10: paid-placement wording (churner exact sentence)', () => {
    it('pins the exact churner sentence in BoostSlot card-tagline', () => {
        assert.ok(
            boostSlot.includes(`<p class="card-tagline">${EXACT}</p>`),
            'BoostSlot.astro must carry the exact sentence in its card-tagline <p>',
        )
    })

    it('bans the old placement phrasing in BoostSlot + sponsor user-facing strings', () => {
        assertNoBanned(boostSlot, 'BoostSlot.astro')
        assertNoBanned(sponsor, 'sponsor/index.astro')
    })

    it('pins the money-bar tail at BoostSlot and in every adapted sponsor spot', () => {
        assert.ok(boostSlot.includes(MONEY_TAIL), 'BoostSlot money-bar tail missing')
        const spots = sponsor.split(MONEY_TAIL).length - 1
        assert.ok(spots >= 3, `sponsor must carry the money-bar tail at meta, Boost blurb and header (found ${spots})`)
        assert.ok(
            sponsor.includes('Sponsorship cannot change a score, a rank, or a badge.'),
            'sponsor eligibility money-bar sentence must survive untouched',
        )
    })

    it('sponsor paid-placement claims stay faithful: above the board, never ranked', () => {
        assert.match(sponsor, /above the board, never ranked/i)
        assert.match(sponsor, /above the board\. Paid placement/i)
    })

    it('negative control: reintroducing the banned phrasing reds the guard logic', () => {
        const planted = `${EXACT} ${BANNED_PHRASE}.`
        assert.throws(() => assertNoBanned(planted, 'fixture'), /banned placement phrasing/)
        const clean = withoutComments('/* note */ <p>Paid placement. Above the board, never ranked.</p>')
        assert.doesNotMatch(clean, BANNED_RE)
    })

    it('negative control: a planted dead-class rule reds the guard logic', () => {
        const planted = `.${DEAD_CLASS} {\n    color: red;\n}`
        assert.throws(() => assertNoDeadClass(planted, 'fixture css'), /dead/)
    })
})

describe('F10: dead CSS a-only', () => {
    it('tokens.css carries no dead icon rule', () => {
        assertNoDeadClass(tokensCss, 'tokens.css')
        assertNoDeadClass(legacyCss, 'legacy.css')
    })

    it('.feature-card is untouched by this change (still present)', () => {
        assert.match(legacyCss, /\.feature-card\b/, '.feature-card must survive')
    })
})
