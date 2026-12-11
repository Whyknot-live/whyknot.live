/**
 * Guards GOAL-14 wiring: verification badges carry their real date, and the
 * maker profile shows live claim status (2026-12-11).
 *
 * The build data already carries `verifiedAt` (from an approved domain claim:
 * `domain-claim.ts` and `claim-merge.ts`), and `VerifyBadge` renders
 * `Verified · <date>` when it is passed one — but the binary usages passed
 * state only, so a verified profile showed the same dateless label as an
 * unverified one. This reads the real page sources (comments stripped) and
 * requires every ternary-state badge to also pass `date` derived from
 * `verifiedAt` via `formatDate`, and the maker page to mount `ClaimStatus`
 * live polling beside its static build-time badge.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const withoutComments = (source: string) =>
    source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '')

const readPage = (rel: string) => withoutComments(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'))

/** Every VerifyBadge tag whose state is the verified/unverified ternary. */
function ternaryBadges(source: string): string[] {
    return [...source.matchAll(/<VerifyBadge\b[^>]*>/g)]
        .map((m) => m[0])
        .filter((tag) => /state=\{[^}]*\?/.test(tag) && tag.includes("'verified'"))
}

/** Ternary badges that still pass no date derived from verifiedAt. */
function badgesMissingDate(source: string): string[] {
    return ternaryBadges(source).filter(
        (tag) => !/date=\{[^}]*verifiedAt[^}]*formatDate\(/.test(tag),
    )
}

function hasClaimStatusMount(source: string): boolean {
    return (
        /import\s+ClaimStatus\s+from\s+['"][^'"]*ClaimStatus\.astro['"]/.test(source) &&
        /<ClaimStatus\s+makerHandle=\{maker\.slug\}/.test(source)
    )
}

/** The ternary-badge usages each page must keep (a deleted usage must not pass vacuously). */
const EXPECTED: Array<[rel: string, ternaryBadges: number]> = [
    ['pages/sites/[slug].astro', 2],
    ['pages/maker/[handle].astro', 1],
    ['pages/launches/[slug].astro', 1],
    ['pages/index.astro', 1],
    ['pages/trending/index.astro', 1],
]

describe('verification badges carry their verified date', () => {
    for (const [rel, expected] of EXPECTED) {
        it(`${rel} passes date from verifiedAt on every ternary badge`, () => {
            const source = readPage(rel)
            assert.strictEqual(
                ternaryBadges(source).length,
                expected,
                `${rel} must keep ${expected} ternary VerifyBadge usage(s)`,
            )
            assert.deepEqual(
                badgesMissingDate(source),
                [],
                `${rel}: every ternary badge must pass date={…verifiedAt ? formatDate(…)}`,
            )
        })
    }

    it('maker/[handle] mounts the live ClaimStatus line beside the static badge', () => {
        const source = readPage('pages/maker/[handle].astro')
        assert.ok(
            hasClaimStatusMount(source),
            'maker/[handle] must import ClaimStatus and render <ClaimStatus makerHandle={maker.slug}',
        )
    })
})

describe('negative controls', () => {
    it('a dateless ternary badge fails the same extraction', () => {
        const fixture = `<VerifyBadge state={maker.verified ? 'verified' : 'unverified'} />`
        assert.deepEqual(badgesMissingDate(fixture), [fixture])
    })

    it('a dated ternary badge passes the same extraction', () => {
        const fixture = `<VerifyBadge state={maker.verified ? 'verified' : 'unverified'} date={maker.verifiedAt ? formatDate(maker.verifiedAt) : undefined} />`
        assert.deepEqual(badgesMissingDate(fixture), [])
    })

    it('a page without the ClaimStatus mount fails the same check', () => {
        assert.equal(hasClaimStatusMount('<p>no live claim line</p>'), false)
        assert.equal(
            hasClaimStatusMount(
                `import ClaimStatus from '../../components/ClaimStatus.astro';\n<p>imported but never rendered</p>`,
            ),
            false,
        )
    })
})
