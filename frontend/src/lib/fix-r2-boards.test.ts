/**
 * AUDIT-1213 step-6 re-score, fix round 2 cluster A (SCR-01/04/05/22/24/25/31/33):
 * source pins for the screens rescore-part1.md still scored <6. House pattern
 * (fix-minors.test.ts): these seams build fine when absent, so only a test
 * reading the source/rendered shape holds them. Every pin carries a negative
 * control in house style where the pre-fix shape is a plausible fixture.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pagesDir = new URL('../pages/', import.meta.url);
const compDir = new URL('../components/', import.meta.url);
const stylesDir = new URL('../styles/', import.meta.url);
const read = (rel: string, base = pagesDir) => readFileSync(new URL(rel, base), 'utf8');

const withoutComments = (source: string) =>
    source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '');

/** Rule body of the first `<selector> { … }` match, or '' when absent. */
function ruleBody(source: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

const primitivesCss = read('components/primitives.css', stylesDir);
const pagesCss = read('components/pages.css', stylesDir);
const formsCss = read('components/forms.css', stylesDir);
const heroCss = read('components/hero.css', stylesDir);
const indexSrc = read('index.astro');

describe('SCR-01 hero poster paints under reduced motion (no live canvas)', () => {
    const constellation = read('HeroConstellation.astro', compDir);

    it('the poster carries a painted knot svg, not an empty div', () => {
        assert.match(
            constellation,
            /constellation-poster[\s\S]*?<svg[^>]*class="constellation-poster-art"/,
            'poster must paint the knot art when WebGL never mounts',
        );
    });

    it('the poster art is positioned in the hero field, not on the headline', () => {
        assert.match(ruleBody(heroCss, '.constellation-poster-art'), /position:\s*absolute/);
        assert.match(ruleBody(heroCss, '.constellation-poster-art'), /width:\s*clamp\(/);
    });

    it('reduced motion never hides the poster (only the live canvas replaces it)', () => {
        const reduced = heroCss.match(/@media \(prefers-reduced-motion: reduce\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
        assert.doesNotMatch(
            reduced,
            /\.constellation-poster[^}]*display:\s*none/,
            'poster must paint under reduced motion',
        );
    });

    it('negative control: an empty poster div fails the paint pin', () => {
        const fixture = '<div class="cover-poster constellation-poster" aria-hidden="true"></div>';
        assert.doesNotMatch(fixture, /<svg[^>]*class="constellation-poster-art"/);
    });
});

describe('SCR-01 proof strip never presents a zero as coverage', () => {
    it('the collections cell renders only when collections exist', () => {
        assert.match(
            indexSrc,
            /\{collections\.length > 0 && \([\s\S]{0,320}curated collections/,
            'collections.length must be guarded before it paints as a count',
        );
    });

    it('negative control: the unguarded zero cell fails', () => {
        const fixture =
            '<span class="proof-num">{collections.length}</span><span class="proof-label">curated collections</span>';
        assert.doesNotMatch(fixture, /\{collections\.length > 0 && \(/);
    });
});

describe('SCR-01 featured placeholder is compact and labelled when no screenshot', () => {
    it('the feature placeholder tile shrinks below the 16/5 slab', () => {
        const body = ruleBody(primitivesCss, '.feature-card .site-shot.is-placeholder');
        const m = body.match(/aspect-ratio:\s*16 \/ (\d+(?:\.\d+)?)/);
        assert.ok(m, 'feature placeholder needs its own aspect-ratio');
        assert.ok(Number(m[1]) <= 4, `feature placeholder aspect 16/${m[1]} is still a tall slab`);
    });

    it('the featured no-screenshot branch carries an honest note, not a lone monogram', () => {
        const at = indexSrc.indexOf('site-shot is-placeholder');
        assert.ok(at > 0, 'featured placeholder branch not found');
        assert.match(
            indexSrc.slice(at, at + 400),
            /No screenshot yet/,
            'featured placeholder must say what is missing',
        );
    });
});

describe('SCR-01 trending rail never cuts an item mid-card at rest', () => {
    it('the rank rail wraps instead of scrolling past a half-visible item', () => {
        assert.match(
            ruleBody(primitivesCss, '.rank-list'),
            /flex-wrap:\s*wrap/,
            'rank-list must wrap so every item is whole',
        );
    });
});

describe('SCR-01 ticker does not repeat terms in a static (reduced-motion) view', () => {
    it('the duplicate marquee copy hides under reduced motion', () => {
        assert.match(
            primitivesCss,
            /\.marquee-track > \[aria-hidden="true"\]\s*\{\s*display:\s*none/,
            'second marquee copy must hide when the track cannot move',
        );
    });
});

describe('SCR-04/33 screenshot viewer: honest empty state, compact tile', () => {
    const viewer = withoutComments(read('ScreenshotViewer.astro', compDir));

    it('the Desktop/Mobile toggle renders only when both captures exist', () => {
        assert.match(
            viewer,
            /const hasBothFrames = Boolean\(desktopSrc && mobileSrc\)/,
            'both-frames derivation must name the two sources',
        );
        assert.match(viewer, /\{hasBothFrames && \(/, 'toggle must not promise captures that are absent');
    });

    it('the no-source branch is a labelled empty state, not a lone monogram slab', () => {
        assert.match(viewer, /shot-viewer-empty/, 'empty viewer needs its compact-state class');
        assert.match(viewer, /No screenshot captured yet/, 'empty viewer must state the absence honestly');
    });

    it('negative control: an unconditional toggle fails the honesty pin', () => {
        const fixture = '<div class="seg-group"><button>Desktop</button><button>Mobile</button></div>';
        assert.doesNotMatch(fixture, /\{hasBothFrames && \(|const hasBothFrames = Boolean\(desktopSrc && mobileSrc\)/);
    });

    it('the launch-media placeholder overrides the tall 16/10 capture tile', () => {
        // Round 3 (SCR-33): compacted from 16/6 to the 16/3 panel — the 16/6 slab
        // still dominated the hero in the re-score captures.
        const body = ruleBody(primitivesCss, '.launch-media .site-shot.is-placeholder');
        assert.match(body, /aspect-ratio:\s*16 \/ 3/, 'launch placeholder must take the compact 16/3 panel, not 16/10');
    });
});

describe('SCR-04/33 breadcrumb clears the viewer toggle', () => {
    it('an article following breadcrumbs carries the space-4 step', () => {
        assert.match(
            primitivesCss,
            /\.breadcrumbs \+ article\s*\{[^}]*margin-top:\s*var\(--space-4\)/,
            'profile/launch heroes sit directly under breadcrumbs with no clearance',
        );
    });

    it('negative control: section-header-only clearance fails the article pin', () => {
        const fixture = '.breadcrumbs + .section-header { margin-top: var(--space-4); }';
        assert.doesNotMatch(fixture, /\.breadcrumbs \+ article\s*\{/);
    });
});

describe('SCR-04/33 FAQ boxes align with the surrounding sections', () => {
    it('.faq-list is not inset to a narrower centred column', () => {
        const body = ruleBody(pagesCss, '.faq-list');
        assert.ok(body, '.faq-list rule missing');
        assert.doesNotMatch(body, /max-width:\s*800px/, 'faq column narrower than every full-width section');
        assert.doesNotMatch(body, /margin:\s*2rem auto/, 'faq column centred against full-width sections');
    });
});

describe('SCR-05 alternatives: gap, said once, cards hug content', () => {
    const primitives = primitivesCss;

    it('.alt-node-header carries a real gap so the name never touches the ring', () => {
        assert.match(
            ruleBody(primitives, '.alt-node-header'),
            /gap:[^;]*var\(--space-3\)/,
            'name runs into the score ring (round 3: two-value gap, space-3 inline)',
        );
    });

    it('the page eyebrow no longer restates the derived explanation', () => {
        const src = read('alternatives/[slug].astro');
        assert.match(
            src,
            /eyebrow="Alternatives"/,
            'eyebrow must be the plain word, derived is said once in the method note',
        );
        assert.doesNotMatch(src, /Alternatives, derived/, 'derived stated in the eyebrow as well as the method note');
    });

    it('the method note is the one place the rule is explained', () => {
        const src = read('alternatives/[slug].astro');
        assert.strictEqual(
            (src.match(/ALTERNATIVES_METHOD_NOTE/g) ?? []).length,
            2,
            'method note constant used once (plus its import)',
        );
        assert.match(src, /showHint=\{false\}/, 'graph hint must stay suppressed on the alternatives page');
    });

    it('cards hug their content instead of stretching into a void', () => {
        assert.match(
            ruleBody(primitives, '.alt-nodes-grid'),
            /align-items:\s*start/,
            'stretched cards leave a void under the hint line',
        );
    });
});

describe('SCR-22 claim form: one input definition at the 38px token, visible progression', () => {
    it('pages.css no longer redefines the form input (forms.css is the single owner)', () => {
        const stripped = withoutComments(pagesCss);
        assert.strictEqual(
            (stripped.match(/\.form-input\b/g) ?? []).length,
            0,
            'pages.css duplicate .form-input wins padding and starves the token height',
        );
    });

    // Comments stripped: the rule body carries an explanatory comment whose
    // braces would truncate a naive first-`}` extraction.
    const inputGroup = () =>
        withoutComments(formsCss).match(/\.form-input,\s*\.form-textarea,\s*\.form-select\s*\{([^}]*)\}/)?.[1] ?? '';

    it('forms.css heights the input from the token', () => {
        assert.match(
            inputGroup(),
            /height:\s*var\(--input-height\)/,
            'the shared input rule must carry the token height',
        );
    });

    it('the token flex-basis clamp is released (the real 20px cause)', () => {
        // tokens.css `.form-input { flex: 1 }` → flex-basis 0% inside the column
        // .form-group overrides height (measured 20px, DOM probe). forms.css
        // loads after tokens.css, so basis:auto there restores the token height.
        assert.match(
            inputGroup(),
            /flex-basis:\s*auto/,
            'flex-basis 0% from tokens.css must not override the height token',
        );
    });

    it('the token is the 38px standard', () => {
        const tokens = read('tokens.css', stylesDir);
        assert.match(tokens, /--input-height:\s*2\.375rem/, 'token must stay 2.375rem (38px)');
    });

    it('negative control: a height-less duplicate definition fails the single-owner pin', () => {
        const fixture = '.form-input, .form-textarea { width: 100%; padding: 0.75rem 1rem; }';
        assert.strictEqual((fixture.match(/\.form-input\b/g) ?? []).length > 0, true, 'fixture must trip the pin');
    });

    it('the current step is visibly progressed, completed steps are marked done', () => {
        assert.match(
            formsCss,
            /\.form-steps li\[aria-current="step"\]\s*\{[^}]*background:/,
            'current step needs a filled treatment',
        );
        assert.match(formsCss, /\.form-steps li\[data-done="true"\]\s*\{/, 'completed steps need their own treatment');
        const claim = read('ClaimForm.astro', compDir);
        assert.match(claim, /setAttribute\('data-done', 'true'\)/, 'step navigation must mark passed steps done');
    });

    it('the what-happens-next slab separates from the page in both themes', () => {
        const src = read('maker/claim/index.astro');
        assert.doesNotMatch(
            src,
            /data-tone="subtle"/,
            'subtle tone is bg-alt: in dark it merges with the page background',
        );
    });
});

describe('SCR-24/25 board sparkline geometry reads as a trend', () => {
    const frame = read('BoardStatFrame.astro', compDir);

    it('the svg viewBox is the tall padded stage, not the 120x36 fragment', () => {
        assert.match(frame, /viewBox="0 0 280 72"/, 'sparkline stage must grow so the trend has room to read');
        assert.doesNotMatch(frame, /viewBox="0 0 120 36"/, '120x36 fragment clips the trend onto the border');
    });

    it('an area polygon fills under the line', () => {
        assert.match(frame, /id="board-stats-spark-area"/, 'area fill must ship in the svg');
        assert.match(frame, /<polygon id="board-stats-spark-area"/, 'area is a polygon under the polyline');
    });

    it('points are padded at both ends so a flat series sits mid-stage, never on the floor', () => {
        assert.match(frame, /const padY = 10/, 'vertical padding constant');
        assert.match(frame, /const padX = 6/, 'horizontal padding constant');
        assert.match(
            frame,
            /padY \+ \(1 - \(value - lo\) \/ span\) \* \(height - padY \* 2\)/,
            'y must be inset by padY at both extremes (flat series = centre, not floor)',
        );
    });

    it('negative control: the floor-clipped formula fails the padding pin', () => {
        const fixture = '`${(step * i).toFixed(1)},${(height - 4 - ((value - lo) / span) * (height - 8)).toFixed(1)}`';
        assert.doesNotMatch(fixture, /padY \+ \(1 - \(value - lo\) \/ span\) \* \(height - padY \* 2\)/);
    });

    it('the area fill is themed, not a fixed wash', () => {
        assert.match(
            primitivesCss,
            /\.spark polygon\s*\{[^}]*fill:\s*color-mix/,
            'area fill must follow the theme tokens',
        );
    });

    it('the spark sits in its own bordered box below the tiles', () => {
        assert.match(
            frame,
            /\.board-stats-spark-box\s*\{[^}]*border:/,
            'spark box carries its own border so it cannot merge with tile borders',
        );
    });
});

describe('SCR-24/25 board rail cards compact to their content', () => {
    it('BoardRail panels carry compact padding', () => {
        const rail = read('BoardRail.astro', compDir);
        assert.match(
            rail,
            /\.board-rail-winner,[\s\S]{0,60}\.board-rail-slots\s*\{[^}]*padding:\s*var\(--space-4\)/,
            'rail cards must hug their two lines',
        );
    });
});

describe('SCR-25 week board header and rows', () => {
    const week = read('launches/week.astro');

    it('the archived-week link never points at the current week itself', () => {
        assert.match(
            week,
            /\.filter\(\(w\)\s*=>\s*w !== week\)\s*\.at\(-1\)/,
            'latest archived week must exclude the current week',
        );
    });

    it('negative control: the unfiltered self-link fails', () => {
        const fixture = 'const latestArchivedWeek = launchedWeeks(launches).at(-1);';
        assert.doesNotMatch(fixture, /\.filter\(\(w\) => w !== week\)/);
    });

    it('rows carry position numerals like the rest of the board family', () => {
        assert.match(
            week,
            /<LaunchRow launch=\{launch\} position=\{index \+ 1\} \/>/,
            'week rows must number their positions',
        );
        const row = read('LaunchRow.astro', compDir);
        assert.match(row, /position\?: number/, 'LaunchRow must accept a position');
        assert.match(
            row,
            /aria-label=\{`Position \$\{position\} of newest-first list`\}/,
            'position is labelled as position of the newest-first list, never as a computed rank (round 3 measure label)',
        );
    });

    it('the countdown pill stacks label over value instead of cramming one line', () => {
        assert.match(week, /class="week-countdown-value"/, 'countdown value gets its own line');
        assert.match(
            ruleBody(primitivesCss, '.week-window-pill'),
            /flex-direction:\s*column/,
            'pill stacks instead of cramming',
        );
    });
});

describe('SCR-31 week archive tab state and pager honesty', () => {
    const archive = read('launches/week/[week].astro');

    it('the archive page does not highlight the This-week tab', () => {
        assert.doesNotMatch(archive, /current="week"/, 'archived week must not mark This week current');
        assert.match(archive, /current=\{null\}/, 'archive passes no current board');
    });

    it('the tab bar carries an explicit Archive state on archive pages', () => {
        assert.match(archive, /archiveLabel=\{`Archive/, 'archive state must be visible in the tab bar');
        const tabs = read('LaunchBoardTabs.astro', compDir);
        assert.match(tabs, /current: LaunchBoardKey \| null/, 'tabs accept no-current');
        assert.match(tabs, /archiveLabel/, 'tabs render the archive state chip');
    });

    it('the pager names a skipped week instead of jumping silently', () => {
        assert.match(archive, /prevGapNote|nextGapNote/, 'pager must compute the skipped-week notes');
        assert.match(archive, /had no board/, 'skipped week is named in plain words');
    });

    it('pager links are spaced, not crammed on one line', () => {
        assert.match(archive, /week-archive-nav/, 'pager nav carries its spacing class');
        assert.match(primitivesCss, /\.week-archive-nav\s*\{[^}]*gap:/, 'pager links need a real gap');
    });
});

describe('SCR-33 launch detail extras', () => {
    const detail = read('launches/[slug].astro');

    it('Copy snippet and Get embed badges share one gapped cluster', () => {
        assert.match(
            detail,
            /<div class="cluster"[^>]*>\s*<button\s+type="button"\s+class="btn badge-copy"\s+data-launch-copy\s*>\s*Copy snippet\s*<\/button>\s*<a\s+class="btn"\s+href=\{`\/badges\?launch=\$\{launch\.slug\}`\}\s*>\s*Get embed badges\s*<\/a>\s*<\/div>/,
            'the two actions touch with no gap as separate blocks',
        );
    });

    it('the raw embed HTML is collapsible instead of dominating the section tail', () => {
        assert.match(detail, /<details class="embed-code-details">/, 'embed code sits behind a disclosure');
        assert.match(detail, /<summary[^>]*>View snippet HTML<\/summary>/, 'disclosure is labelled');
    });

    it('MakerCard does not repeat the handle when the name already is the handle', () => {
        // Round 3 (SCR-19/33): the @handle text line is gone entirely — the name
        // link already carries /maker/<handle>, so any handle line duplicates it.
        const card = read('MakerCard.astro', compDir);
        assert.doesNotMatch(card, /@\{handle\}/, 'handle text line must not duplicate the name link');
    });

    it('MakerCard hides zero-count stats instead of presenting 0 as coverage', () => {
        const card = read('MakerCard.astro', compDir);
        assert.match(card, /\{products > 0 && \(/, '0 products cell must hide');
        assert.match(card, /\{launches > 0 && \(/, '0 launches cell must hide');
    });

    it('negative control: the always-shown zero cell fails', () => {
        const fixture = '<span class="stat-pair"><span class="stat-num">{products}</span></span>';
        assert.doesNotMatch(fixture, /\{products > 0 && \(/);
    });
});
