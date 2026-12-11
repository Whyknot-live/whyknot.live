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
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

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

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..')

/** Every .astro under pages + components (same walk as hidden-display-guard). */
function astroFiles(dir: string): string[] {
    const out: string[] = []
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry)
        if (statSync(full).isDirectory()) out.push(...astroFiles(full))
        else if (entry.endsWith('.astro')) out.push(full)
    }
    return out.sort()
}

const sweptSource = (file: string) => withoutComments(readFileSync(file, 'utf8'))

/** All VerifyBadge tags in one source, multi-line included ([^>] spans newlines). */
function allBadgeTags(source: string): string[] {
    return [...source.matchAll(/<VerifyBadge\b[^>]*>/g)].map((m) => m[0])
}

/** MakerCard tags (multi-line, e.g. makers/index and launches/[slug] callers). */
function makerCardTags(source: string): string[] {
    return [...source.matchAll(/<MakerCard\b[^>]*>/g)].map((m) => m[0])
}

/** ClaimStatus distinguishes an outage from an unclaimed handle (F3). */
function hasUnavailableBranch(source: string): boolean {
    return (
        /const render = \(status: string \| null, failed = false\)/.test(source) &&
        source.includes("'Claim status unavailable right now.'") &&
        [...source.matchAll(/render\(null,\s*true\)/g)].length >= 2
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

describe('sweep: every ternary verified badge everywhere carries its date (F2)', () => {
    it('sweeps all pages+components .astro: each ? \'verified\' ternary tag carries date={…verifiedAt…} in the same tag', () => {
        const files = [...astroFiles(join(SRC, 'pages')), ...astroFiles(join(SRC, 'components'))]
        let ternaryTotal = 0
        const missing: string[] = []
        for (const file of files) {
            const source = sweptSource(file)
            const rel = relative(SRC, file)
            for (const tag of allBadgeTags(source)) {
                // Exemption by shape: static state="verified" demo tags and variable
                // state={verification} have no `? 'verified'` ternary and never match.
                if (!/state=\{[^}]*\?\s*'verified'/.test(tag)) continue
                ternaryTotal++
                if (!/date=\{[^}]*verifiedAt/.test(tag)) missing.push(`${rel}: ${tag.trim()}`)
            }
        }
        // 6 page usages + SiteCard.astro:51 — a deleted or added usage must not pass silently.
        assert.strictEqual(ternaryTotal, 7, `sweep must find exactly 7 ternary verified badges across ${files.length} .astro files, found ${ternaryTotal}`)
        assert.deepEqual(missing, [], 'every ternary verified badge must carry date derived from verifiedAt in the same tag')
    })

    it('SiteCard declares verifiedAt on SiteCardData and wires its badge date from site.verifiedAt', () => {
        const source = withoutComments(readFileSync(new URL('../components/SiteCard.astro', import.meta.url), 'utf8'))
        assert.ok(/verifiedAt\?: Date/.test(source), 'SiteCardData must declare verifiedAt?: Date')
        const badge = ternaryBadges(source).find((tag) => tag.includes('site.verified'))
        assert.ok(badge, 'SiteCard must keep its ternary verified badge')
        assert.ok(/date=\{[^}]*site\.verifiedAt/.test(badge), 'SiteCard badge date must be derived from site.verifiedAt in the tag')
    })

    it('MakerCard declares verifiedDate and passes it only when verification is verified', () => {
        const source = withoutComments(readFileSync(new URL('../components/MakerCard.astro', import.meta.url), 'utf8'))
        assert.ok(/verifiedDate\?: string/.test(source), 'MakerCard Props must declare verifiedDate?: string')
        const badge = allBadgeTags(source).find((tag) => tag.includes('state={verification}'))
        assert.ok(badge, 'MakerCard must keep its state={verification} badge')
        assert.ok(
            /date=\{verification\s*===\s*'verified'\s*\?\s*verifiedDate/.test(badge),
            'MakerCard badge must pass date={verification === \'verified\' ? verifiedDate …}',
        )
    })

    for (const rel of ['pages/makers/index.astro', 'pages/launches/[slug].astro']) {
        it(`${rel} MakerCard caller passes verifiedDate from verifiedAt when verification is ternary`, () => {
            const source = readPage(rel)
            assert.ok(/formatDate/.test(source), `${rel} must import/use formatDate for verifiedDate`)
            const tag = makerCardTags(source).find((t) => /verification=\{[^}]*\?\s*'verified'/.test(t))
            assert.ok(tag, `${rel} must keep a MakerCard caller with ternary verification`)
            assert.ok(
                /verifiedDate=\{[^}]*verifiedAt[^}]*formatDate\(/.test(tag),
                `${rel}: MakerCard tag must pass verifiedDate={…verifiedAt ? formatDate(…)}`,
            )
        })
    }

    it('ClaimStatus source has a distinct unavailable branch for load failures (F3)', () => {
        const source = withoutComments(readFileSync(new URL('../components/ClaimStatus.astro', import.meta.url), 'utf8'))
        assert.ok(hasUnavailableBranch(source), 'ClaimStatus render must take a failed flag, label outages distinctly, and call render(null, true) on load error paths')
        assert.ok(source.includes("'Unclaimed: editor-maintained.'"), 'claim:null must still render the existing Unclaimed label')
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

    it('sweep extraction: MakerCard-internal variable state alone is exempt by shape (covered by MakerCard asserts, not the sweep)', () => {
        const fixture = `<VerifyBadge state={verification} />`
        // No `? 'verified'` ternary → the sweep does not count it at all. This is why
        // MakerCard/MakerCard-caller wiring has its own asserts above.
        assert.strictEqual(ternaryBadges(fixture).length, 0)
        assert.ok(!/state=\{[^}]*\?\s*'verified'/.test(fixture))
    })

    it('old-style ClaimStatus render (no failed branch) fails the unavailable check', () => {
        const fixture = `const render = (status) => { label.textContent = claimLabel(status) };\nconst load = async () => { render(null) }`
        assert.equal(hasUnavailableBranch(fixture), false)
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
