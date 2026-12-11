import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync, existsSync } from 'node:fs'

// REVERSE-ENGINEER §10 step 5 (11 Dec 2026), states skeleton slice: a knot
// skeleton (character loop 1.3s, colour-pulse boxes 1.4s, indeterminate bar
// 1.1s, graded opacity, static poster under reduced motion) shown only where
// a real client fetch happens — the board stat frame and the launch-status
// shell. Decorative boxes: the caller's existing status line stays the sole
// announcer. Board render states (empty-finished / far-future / the empty-week
// 1970 eyebrow) are NOT built here — they wait on the F13 clock ruling (ASK.md).
// Source guards, house pattern.

const root = new URL('../', import.meta.url)
const read = (rel: string) => (existsSync(new URL(rel, root)) ? readFileSync(new URL(rel, root), 'utf8') : '')

const skeleton = read('components/KnotSkeleton.astro')
const frame = read('components/BoardStatFrame.astro')
const launchStatus = read('pages/launch-status/index.astro')
const designSystem = read('pages/design-system.astro')
const primitives = read('styles/components/primitives.css')
const globalCss = read('styles/global.css')

const rule = (source: string, selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const match = source.match(new RegExp(`(?:^|\\n)[ \\t]*${escaped}[^{]*\\{([^}]*)\\}`))
    assert.ok(match, `${selector} rule exists`)
    return match![1]
}

/** Contents of every @media (prefers-reduced-motion: reduce) block, brace-matched. */
const reducedBlocks = (source: string): string[] => {
    const blocks: string[] = []
    const marker = '@media (prefers-reduced-motion: reduce)'
    let at = source.indexOf(marker)
    while (at > -1) {
        const open = source.indexOf('{', at)
        let depth = 0
        let end = open
        for (; end < source.length; end += 1) {
            if (source[end] === '{') depth += 1
            else if (source[end] === '}') {
                depth -= 1
                if (depth === 0) break
            }
        }
        blocks.push(source.slice(open, end + 1))
        at = source.indexOf(marker, end)
    }
    return blocks
}

/** The new knot-skeleton CSS block: from its header comment to its reduced block end. */
const skeletonCss = (): string => {
    const start = primitives.indexOf('/* Knot skeleton')
    assert.ok(start > -1, 'knot-skeleton CSS block header comment exists')
    const reducedAt = primitives.indexOf('@media (prefers-reduced-motion: reduce)', start)
    assert.ok(reducedAt > start, 'a reduced-motion block follows the knot-skeleton rules')
    const end = primitives.indexOf('\n}\n', reducedAt)
    assert.ok(end > reducedAt, 'the reduced-motion block closes at column 0')
    return primitives.slice(start, end + 3)
}

describe('KnotSkeleton component (decorative, knot character)', () => {
    it('exists, is aria-hidden, owns no live region, and reuses HeroKnot', () => {
        assert.ok(skeleton.length > 0, 'KnotSkeleton.astro exists')
        assert.match(skeleton, /aria-hidden="true"/, 'boxes are decorative')
        assert.doesNotMatch(skeleton, /role="status"|aria-live/, 'the caller status line is the sole announcer')
        assert.match(skeleton, /import HeroKnot from/, 'reuses the shipped knot poster asset')
        assert.doesNotMatch(skeleton, /data-count=/, 'never data-count: Layout count-up observer (Layout.astro:424) would replace the boxes with a counting number')
        assert.match(skeleton, /variant.*cells.*lines|variant === 'cells'/, 'cells and lines variants exist')
    })

    it('renders mark, indeterminate bar track, and boxes — no figures, no numbers', () => {
        assert.match(skeleton, /knot-skeleton-mark/)
        assert.match(skeleton, /knot-skeleton-bar/)
        assert.match(skeleton, /knot-skeleton-box/)
        assert.doesNotMatch(skeleton, /data-board-stat|data-stat=|formatCount/, 'no fake figures are painted')
    })
})

describe('knot-skeleton motion families (§6.3 numbers)', () => {
    it('mark tightens/loosens on the 1.3s character loop', () => {
        assert.match(rule(primitives, '.knot-skeleton-mark'), /animation:\s*knot-skeleton-tighten 1\.3s[^;]*infinite/)
        const frames = primitives.match(/@keyframes knot-skeleton-tighten \{([\s\S]*?)\n\}/)
        assert.ok(frames, 'tighten keyframes exist')
        assert.match(frames![1], /scale\(0\.9[0-9]?\)/, 'the loop tightens (scale below 1)')
    })

    it('boxes colour-pulse 1.4s between the skeleton tokens, never a gradient', () => {
        assert.match(rule(primitives, '.knot-skeleton-box'), /animation:\s*knot-skeleton-pulse 1\.4s[^;]*infinite/)
        const frames = primitives.match(/@keyframes knot-skeleton-pulse \{([\s\S]*?)\n\}/)
        assert.ok(frames, 'pulse keyframes exist')
        assert.match(frames![1], /background-color:\s*var\(--skeleton-base\)/)
        assert.match(frames![1], /background-color:\s*var\(--skeleton-shine\)/)
        assert.doesNotMatch(skeletonCss(), /linear-gradient/, 'colour pulse, not a gradient sweep')
    })

    it('rows fade by level (1 / 0.8 / 0.6) with per-box delays 0–330ms', () => {
        assert.match(primitives, /\.knot-skeleton-lines > \.knot-skeleton-box:nth-child\(2\) \{[^}]*opacity:\s*0\.8/)
        assert.match(primitives, /\.knot-skeleton-lines > \.knot-skeleton-box:nth-child\(3\) \{[^}]*opacity:\s*0\.6/)
        assert.match(primitives, /\.knot-skeleton-cell:nth-child\(2\) \{[^}]*opacity:\s*0\.8/)
        assert.match(primitives, /\.knot-skeleton-cell:nth-child\(3\) \{[^}]*opacity:\s*0\.6/)
        assert.match(skeletonCss(), /animation-delay:\s*330ms/, 'delays reach 330ms inside the block')
    })

    it('indeterminate bar sweeps at 1.1s', () => {
        assert.match(primitives.match(/\.knot-skeleton-bar \{([^}]*)\}/)?.[1] ?? '', /animation:\s*knot-skeleton-bar 1\.1s[^;]*infinite/, 'the bar itself (not its track) sweeps at 1.1s')
        assert.match(primitives, /@keyframes knot-skeleton-bar \{/)
    })

    it('uses existing tokens only: no hex, no font-family in the new block', () => {
        const block = skeletonCss()
        assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, 'no new hues')
        assert.doesNotMatch(block, /font-family/, 'no new fonts')
    })
})

describe('reduced motion: static poster, pulse off, bar dimmed', () => {
    it('one block kills mark, box and bar animations explicitly', () => {
        const kill = reducedBlocks(primitives).find(
            (b) => b.includes('.knot-skeleton-mark') && b.includes('.knot-skeleton-box') && b.includes('.knot-skeleton-bar'),
        )
        assert.ok(kill, 'a reduced block names all three new families')
        assert.match(kill!, /animation:\s*none/, 'all three families are killed')
    })

    it('bar is dimmed static and boxes rest at the base colour', () => {
        const kill = reducedBlocks(primitives).find((b) => b.includes('.knot-skeleton-bar'))
        assert.ok(kill, 'reduced block with the bar exists')
        assert.match(kill!, /\.knot-skeleton-bar \{[^}]*opacity:\s*0\.35/)
        assert.match(kill!, /background:\s*var\(--skeleton-base\)|background-color:\s*var\(--skeleton-base\)/)
    })

    it('no hover transform exists to kill (vote-motion M1 lesson, by construction)', () => {
        assert.doesNotMatch(primitives, /\.knot-skeleton[^{]*:hover/, 'the skeleton has no hover rules at all')
    })
})

describe('board stat frame: skeleton only during the real fetch', () => {
    it('renders the cells skeleton once, visible, before the hidden grid', () => {
        assert.match(frame, /import KnotSkeleton from/)
        assert.strictEqual((frame.match(/<KnotSkeleton /g) ?? []).length, 1, 'skeleton rendered once')
        assert.match(frame, /<div id="board-stats-skeleton">\s*<KnotSkeleton variant="cells"/)
        const skeletonAt = frame.indexOf('id="board-stats-skeleton"')
        const gridAt = frame.indexOf('id="board-stats-grid"')
        assert.ok(skeletonAt > -1 && gridAt > skeletonAt, 'skeleton sits where the grid will appear')
        assert.doesNotMatch(frame, /id="board-stats-skeleton"[^>]*hidden/, 'skeleton ships visible (the fetch is in flight)')
    })

    it('hides the skeleton on success and on error; gate and status pair unchanged', () => {
        assert.strictEqual((frame.match(/board-stats-skeleton[^;]*hidden = true|getElementById\('board-stats-skeleton'\)/g) ?? []).length >= 1, true, 'script finds the skeleton wrapper')
        const success = frame.slice(frame.indexOf('grid.hidden = false') - 400, frame.indexOf('grid.hidden = false'))
        assert.match(success, /skeleton[^;]*hidden = true/, 'skeleton hides before the grid reveals')
        const caught = frame.slice(frame.indexOf('} catch {'))
        assert.match(caught, /skeleton[^;]*hidden = true/, 'skeleton hides in the catch too (no stuck skeleton)')
        const gate = frame.indexOf('isReadableCount(stats[key])')
        assert.ok(gate > -1 && gate < frame.indexOf('grid.hidden = false'), 'readability gate still precedes the reveal')
        assert.match(frame, /id="board-stats-readat"[^>]*role="status"/)
        assert.match(frame, /id="board-stats-error"[^>]*role="status"/)
    })

    it('noscript hides the skeleton (no JS means no fetch means no fake loading)', () => {
        assert.match(frame, /<noscript>[\s\S]*?#board-stats-skeleton\{display:none\}/)
    })

    it('holds F15: hidden skeleton is beaten by the global rule, display restored after', () => {
        assert.match(globalCss, /\[hidden\]\s*\{\s*display:\s*none !important;/, 'global [hidden] !important rule present')
    })
})

describe('launch-status shell: skeleton under the retained status text', () => {
    it('renders the lines skeleton once, keeps the live region and hidden body', () => {
        assert.match(launchStatus, /import KnotSkeleton from/)
        assert.strictEqual((launchStatus.match(/<KnotSkeleton /g) ?? []).length, 1, 'skeleton rendered once')
        assert.match(launchStatus, /<div id="listing-skeleton">\s*<KnotSkeleton variant="lines"/)
        assert.match(launchStatus, /id="listing-root" aria-live="polite"/, 'section live region retained')
        assert.match(launchStatus, /Reading this listing/, 'loading status text retained as the announcer')
        assert.match(launchStatus, /id="listing-body" hidden/, 'body still ships hidden')
    })

    it('show() hides the skeleton on every outcome', () => {
        const showAt = launchStatus.indexOf('function show(')
        const scope = launchStatus.slice(showAt, showAt + 700)
        assert.match(scope, /skeleton[^;]*hidden = true/, 'show() hides the skeleton before painting copy')
        assert.doesNotMatch(launchStatus, /listing-skeleton"[^>]*hidden/, 'skeleton ships visible while fetching')
    })

    it('noscript hides the skeleton', () => {
        assert.match(launchStatus, /<noscript>[\s\S]*?#listing-skeleton\{display:none\}/)
    })
})

describe('no fake loading anywhere else', () => {
    it('SSG boards, search and newsletter render no skeleton', () => {
        for (const rel of [
            'pages/launches/index.astro',
            'pages/launches/week.astro',
            'pages/launches/month.astro',
            'pages/launches/rising.astro',
            'pages/launches/upcoming.astro',
            'pages/launches/winners/index.astro',
            'pages/search/index.astro',
            'pages/newsletter/index.astro',
            'pages/stats.astro',
        ]) {
            assert.doesNotMatch(read(rel), /KnotSkeleton/, `${rel} carries no skeleton (SSG or named remainder)`)
        }
    })

    it('design-system showcases the knot skeleton', () => {
        assert.match(designSystem, /import KnotSkeleton from/)
        assert.match(designSystem, /<KnotSkeleton variant="lines"/)
        assert.match(designSystem, /<KnotSkeleton variant="cells"/)
    })
})
