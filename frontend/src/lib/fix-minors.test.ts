/**
 * AUDIT-1213 MINOR+POLISH sweep (fix-minors): source pins for the named
 * minors. House pattern (fix-m8): these seams build and typecheck fine when
 * absent, so only a test reading the source holds them. Contrast pins compute
 * real ratios from the token hex (contrast-tokens.test.ts math).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractCssRuleBlocks, readSource, stripAstroComments, stripCssComments } from './guard-helpers';

const readPage = (rel: string) => readSource(import.meta.url, `../pages/${rel}`);
const readComp = (rel: string) => readSource(import.meta.url, `../components/${rel}`);
const readStyle = (rel: string) => readSource(import.meta.url, `../styles/${rel}`);

const screenerCss = readStyle('components/screener.css');
const tokensCss = readStyle('tokens.css');
const primitivesCss = readStyle('components/primitives.css');

type Rgb = { r: number; g: number; b: number };
const hex = (s: string): Rgb => ({
    r: parseInt(s.slice(1, 3), 16),
    g: parseInt(s.slice(3, 5), 16),
    b: parseInt(s.slice(5, 7), 16),
});
const lum = ({ r, g, b }: Rgb): number => {
    const f = (c: number) => {
        c /= 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
};
const ratio = (a: Rgb, b: Rgb): number => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};
const tok = (block: string, name: string): string | null => {
    const m = block.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*(#[0-9a-fA-F]{6})`));
    return m ? m[1] : null;
};

const hasUndimmedWaitingStep = (css: string): boolean => {
    const blocks = extractCssRuleBlocks(stripCssComments(css), /^\.scan-step$/);
    return blocks.length > 0 && blocks.every((rule) => !/opacity:\s*0\.\d/.test(rule));
};

const hasAccessibleSurfaceTokens = (css: string): boolean => {
    const clean = stripCssComments(css);
    const light = clean.match(/:root\s*\{([^}]*)\}/)?.[1] ?? '';
    const dark = clean.match(/:root\[data-theme=["']?dark["']?\]\s*\{([^}]*)\}/)?.[1] ?? '';
    for (const block of [light, dark]) {
        const surfaceHex = tok(block, '--color-surface');
        const mutedHex = tok(block, '--color-text-muted');
        const textHex = tok(block, '--color-text');
        if (!surfaceHex || !mutedHex || !textHex) return false;
        const surface = hex(surfaceHex);
        if (ratio(hex(mutedHex), surface) < 4.5) return false;
        if (ratio(hex(textHex), surface) < 4.5) return false;
    }
    return true;
};

const pinsLaunchStatusBadgeChip = (src: string): boolean =>
    /#listing-eyebrow\s*\{[^}]*align-self:\s*flex-start/.test(stripAstroComments(src));

const hasUnified404Buttons = (src: string): boolean => {
    const clean = stripAstroComments(src);
    if (/btn-secondary/.test(clean)) return false;
    const cluster = clean.match(/<div class="cluster">([\s\S]*?)<\/div>/)?.[1] ?? '';
    return (cluster.match(/class="btn"/g) ?? []).length === 1 && (cluster.match(/btn-ghost/g) ?? []).length === 2;
};

const hasPanelSizedKnot = (aboutSrc: string, emptySrc: string, blogSrc: string): boolean => {
    const about = stripAstroComments(aboutSrc);
    const empty = stripAstroComments(emptySrc);
    const blog = stripAstroComments(blogSrc);
    return (
        /<HeroKnot size="md"/.test(about) &&
        /knotSize/.test(empty) &&
        /<HeroKnot size=\{knotSize\}/.test(empty) &&
        /knotSize="md"/.test(blog)
    );
};

const updatesConfirmHeading = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return (
        /querySelector<HTMLElement>\('h1'\)|data-confirm-heading/.test(clean) &&
        /\.textContent = outcome\.copy\.title/.test(clean)
    );
};

const hidesInternalPathsInMethodology = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return !/backend\/src\//.test(clean) && !/frontend\/src\//.test(clean) && !/\/api\/sponsor\/metrics/.test(clean);
};

const avoidsThirdPartyNames = (screenerSrc: string, ogSrc: string): boolean =>
    !/label: '(Astro|Linear|Resend|Raycast)'/.test(stripAstroComments(screenerSrc)) &&
    !/X, LinkedIn and Slack/.test(stripAstroComments(ogSrc));

const spacesInspectorAlsoInTools = (src: string): boolean => {
    const clean = stripAstroComments(src);
    const para = clean.match(/<p class="([^"]*)">\s*Also in tools:/)?.[1] ?? '';
    if (!para) return false;
    const cls = para.split(' ').pop() ?? '';
    return new RegExp(`\\.${cls}\\s*\\{[^}]*margin-top`).test(clean);
};

const revealsEditRecoveryActions = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return (
        /data-edit-actions/.test(clean) &&
        /href="\/contact">\s*Contact us\s*</.test(clean) &&
        /href="\/submit">\s*Submit a launch\s*</.test(clean) &&
        /editActions\)\.hidden = false|editActions\.hidden = false/.test(clean)
    );
};

const hasTopicCardAffordance = (src: string): boolean =>
    /collection-card-link[\s\S]*?aria-hidden="true">→</.test(stripAstroComments(src));

const rendersWinnerFullWidth = (src: string): boolean => {
    const clean = stripAstroComments(src);
    const at = clean.indexOf('<LaunchCard launch={winner}');
    if (at <= 0) return false;
    return !/card-grid/.test(clean.slice(Math.max(0, at - 220), at));
};

const hidesScheduledLaunchCardFoot = (src: string): boolean => /\{!scheduled && \(/.test(stripAstroComments(src));

const compactsSponsoredSlabs = (primCss: string, launchesSrc: string, makerSrc: string): boolean =>
    /\.boost-slot,[\s\S]{0,80}\.sponsor-aside \{[^}]*padding:\s*var\(--space-4\)/.test(stripCssComments(primCss)) &&
    /<BoostSlot \/>/.test(stripAstroComments(launchesSrc)) &&
    /sponsor-aside/.test(stripAstroComments(makerSrc));

describe('SCR-39: waiting scan steps clear 4.5:1 in both themes', () => {
    it('carries no sub-1 opacity dimming the waiting text', () => {
        assert.strictEqual(hasUndimmedWaitingStep(screenerCss), true);
    });

    it('negative control: dimming .scan-step with opacity: 0.55 fails the guard', () => {
        assert.strictEqual(hasUndimmedWaitingStep('.scan-step { opacity: 0.55; }'), false);
    });

    it('muted and text tokens on the surface clear 4.5:1 undimmed, both themes', () => {
        assert.strictEqual(hasAccessibleSurfaceTokens(tokensCss), true);
    });

    it('negative control: low-contrast muted token fails the contrast guard', () => {
        assert.strictEqual(
            hasAccessibleSurfaceTokens(
                ':root { --color-surface: #ffffff; --color-text-muted: #cccccc; --color-text: #111111; } :root[data-theme=dark] { --color-surface: #111111; --color-text-muted: #aaaaaa; --color-text: #ffffff; }',
            ),
            false,
        );
    });
});

describe('SCR-34: launch-status badge is a chip, not a full-width bar', () => {
    it('pins the eyebrow badge to fit-content width in the column card', () => {
        assert.strictEqual(pinsLaunchStatusBadgeChip(readPage('launch-status/index.astro')), true);
    });

    it('negative control: removing align-self: flex-start fails the badge chip guard', () => {
        assert.strictEqual(
            pinsLaunchStatusBadgeChip('<style>#listing-eyebrow { display: inline-flex; }</style>'),
            false,
        );
    });
});

describe('SCR-64: 404 recovery buttons share one primary + quiet treatment', () => {
    it('uses one primary btn and quiet ghost secondaries, no btn-secondary', () => {
        assert.strictEqual(hasUnified404Buttons(readPage('404.astro')), true);
    });

    it('negative control: reintroducing btn-secondary fails the 404 button guard', () => {
        assert.strictEqual(
            hasUnified404Buttons(
                '<div class="cluster"><a class="btn">Home</a><a class="btn btn-secondary">Back</a></div>',
            ),
            false,
        );
    });
});

describe('SCR-53/54: knot mark at panel size on about + journal empty state', () => {
    it('about renders the knot at md and EmptyState forwards knotSize', () => {
        assert.strictEqual(
            hasPanelSizedKnot(readPage('about.astro'), readComp('EmptyState.astro'), readPage('blog.astro')),
            true,
        );
    });

    it('negative control: dropping knotSize="md" from blog.astro fails the knot size guard', () => {
        assert.strictEqual(
            hasPanelSizedKnot(readPage('about.astro'), readComp('EmptyState.astro'), '<EmptyState title="Journal" />'),
            false,
        );
    });
});

describe('SCR-43: confirm page heading follows the outcome state', () => {
    it('script writes the outcome title into the page h1', () => {
        assert.strictEqual(updatesConfirmHeading(readPage('newsletter/confirm.astro')), true);
    });

    it('negative control: leaving h1 static fails the confirm heading guard', () => {
        assert.strictEqual(updatesConfirmHeading('<script>const el = document.querySelector("p");</script>'), false);
    });
});

describe('SCR-58: methodology exposes no internal source paths', () => {
    it('carries no backend/frontend source paths or internal API path in public copy', () => {
        assert.strictEqual(hidesInternalPathsInMethodology(readPage('legal/methodology.astro')), true);
    });

    it('negative control: leaking backend/src/ path fails the methodology guard', () => {
        assert.strictEqual(hidesInternalPathsInMethodology('<p>See backend/src/routes/stats.ts</p>'), false);
    });
});

describe('SCR-38/52: no third-party platform names in screener examples or OG explainer', () => {
    it('screener sample shortcuts and OG explainer avoid third-party platform names', () => {
        assert.strictEqual(
            avoidsThirdPartyNames(readPage('screener/index.astro'), readPage('tools/og-card.astro')),
            true,
        );
    });

    it('negative control: naming Linear in screener shortcuts fails the guard', () => {
        assert.strictEqual(avoidsThirdPartyNames("const s = { label: 'Linear' }", '<p>generic</p>'), false);
    });
});

describe('SCR-51: inspector "Also in tools" line gets paragraph spacing', () => {
    it('the line after the limits list carries a spacing rule on this page', () => {
        assert.strictEqual(spacesInspectorAlsoInTools(readPage('tools/inspector.astro')), true);
    });

    it('negative control: omitting margin-top on the paragraph class fails the guard', () => {
        assert.strictEqual(
            spacesInspectorAlsoInTools(
                '<p class="also-tools">Also in tools:</p><style>.also-tools { color: inherit; }</style>',
            ),
            false,
        );
    });
});

describe('SCR-36: edit dead end offers Contact us + Submit a launch', () => {
    it('fail states reveal action links to /contact and /submit', () => {
        assert.strictEqual(revealsEditRecoveryActions(readPage('edit.astro')), true);
    });

    it('negative control: omitting editActions.hidden = false fails the edit recovery guard', () => {
        assert.strictEqual(
            revealsEditRecoveryActions(
                '<div data-edit-actions><a href="/contact">Contact us</a><a href="/submit">Submit a launch</a></div>',
            ),
            false,
        );
    });
});

describe('SCR-12: topic cards show a link affordance', () => {
    it('each topic card link ends with an arrow affordance', () => {
        assert.strictEqual(hasTopicCardAffordance(readPage('topics/index.astro')), true);
    });

    it('negative control: text-only topic card link fails the affordance guard', () => {
        assert.strictEqual(hasTopicCardAffordance('<a class="collection-card-link">Design</a>'), false);
    });
});

describe('SCR-30: winner detail is full-width, not a half-width grid cell', () => {
    it('winner LaunchCard is not wrapped in the 2-col card grid', () => {
        assert.strictEqual(rendersWinnerFullWidth(readPage('launches/winners/[week].astro')), true);
    });

    it('negative control: wrapping winner LaunchCard in card-grid fails the guard', () => {
        assert.strictEqual(
            rendersWinnerFullWidth('<div class="card-grid"><LaunchCard launch={winner} /></div>'),
            false,
        );
    });
});

describe('scheduled LaunchCard: no vote capsule or comment count pre-launch', () => {
    it('the foot renders only for live launches', () => {
        assert.strictEqual(hidesScheduledLaunchCardFoot(readComp('LaunchCard.astro')), true);
    });

    it('negative control: unconditional card foot fails the scheduled guard', () => {
        assert.strictEqual(hidesScheduledLaunchCardFoot('<footer class="card-foot">0 comments</footer>'), false);
    });
});

describe('SCR-21/24: sponsored slabs compact to content height', () => {
    it('boost-slot and maker sponsor aside carry the compact padding rule', () => {
        assert.strictEqual(
            compactsSponsoredSlabs(primitivesCss, readPage('launches/index.astro'), readPage('maker/[handle].astro')),
            true,
        );
    });

    it('negative control: dropping compact padding rule fails the slab guard', () => {
        assert.strictEqual(
            compactsSponsoredSlabs(
                '.boost-slot { padding: var(--space-8); }',
                '<BoostSlot />',
                '<aside class="sponsor-aside"></aside>',
            ),
            false,
        );
    });
});
