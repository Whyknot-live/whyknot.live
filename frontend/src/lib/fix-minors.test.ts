/**
 * AUDIT-1213 MINOR+POLISH sweep (fix-minors): source pins for the named
 * minors. House pattern (fix-m8): these seams build and typecheck fine when
 * absent, so only a test reading the source holds them. Contrast pins compute
 * real ratios from the token hex (contrast-tokens.test.ts math).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pagesDir = new URL('../pages/', import.meta.url);
const compDir = new URL('../components/', import.meta.url);
const stylesDir = new URL('../styles/', import.meta.url);
const read = (rel: string, base = pagesDir) => readFileSync(new URL(rel, base), 'utf8');

const screenerCss = read('components/screener.css', stylesDir);
const tokensCss = read('tokens.css', stylesDir);
const primitivesCss = read('components/primitives.css', stylesDir);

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
const tok = (block: string, name: string): string => {
    const m = block.match(new RegExp(`${name.replace(/-/g, '\\-')}:\\s*(#[0-9a-fA-F]{6})`));
    assert.ok(m, `${name} hex not found`);
    return m[1];
};
const lightBlock = tokensCss.match(/:root\s*\{([^}]*)\}/)?.[1] ?? '';
const darkBlock = tokensCss.match(/:root\[data-theme=["']?dark["']?\]\s*\{([^}]*)\}/)?.[1] ?? '';

describe('SCR-39: waiting scan steps clear 4.5:1 in both themes', () => {
    const stepRule = screenerCss.match(/\.scan-step \{([^}]*)\}/)?.[1] ?? '';

    it('carries no sub-1 opacity dimming the waiting text', () => {
        assert.doesNotMatch(
            stepRule,
            /opacity:\s*0\.\d/,
            '.scan-step opacity dims waiting text below 4.5:1 (dark muted measured 3.39:1 at 0.55)',
        );
    });

    it('muted and text tokens on the surface clear 4.5:1 undimmed, both themes', () => {
        for (const [name, block] of [
            ['light', lightBlock],
            ['dark', darkBlock],
        ] as const) {
            const surface = hex(tok(block, '--color-surface'));
            assert.ok(ratio(hex(tok(block, '--color-text-muted')), surface) >= 4.5, `${name} muted on surface`);
            assert.ok(ratio(hex(tok(block, '--color-text')), surface) >= 4.5, `${name} text on surface`);
        }
    });
});

describe('SCR-34: launch-status badge is a chip, not a full-width bar', () => {
    it('pins the eyebrow badge to fit-content width in the column card', () => {
        const src = read('launch-status/index.astro');
        assert.match(
            src,
            /#listing-eyebrow\s*\{[^}]*align-self:\s*flex-start/,
            'badge stretches as a flex-column child without align-self',
        );
    });
});

describe('SCR-64: 404 recovery buttons share one primary + quiet treatment', () => {
    it('uses one primary btn and quiet ghost secondaries, no btn-secondary', () => {
        const src = read('404.astro');
        assert.doesNotMatch(src, /btn-secondary/, 'mixed radius/treatment on the recovery row');
        const cluster = src.match(/<div class="cluster">([\s\S]*?)<\/div>/)?.[1] ?? '';
        assert.strictEqual((cluster.match(/class="btn"/g) ?? []).length, 1, 'exactly one primary');
        assert.strictEqual((cluster.match(/btn-ghost/g) ?? []).length, 2, 'both secondaries quiet ghost');
    });
});

describe('SCR-53/54: knot mark at panel size on about + journal empty state', () => {
    it('about renders the knot at md, not the small scribble size', () => {
        assert.match(read('about.astro'), /<HeroKnot size="md"/);
    });

    it('EmptyState accepts a knot size and the journal empty panel asks for md', () => {
        const empty = read('EmptyState.astro', compDir);
        assert.match(empty, /knotSize/, 'EmptyState has no knot-size seam');
        assert.match(empty, /<HeroKnot size=\{knotSize\}/);
        assert.match(read('blog.astro'), /knotSize="md"/);
    });
});

describe('SCR-43: confirm page heading follows the outcome state', () => {
    it('script writes the outcome title into the page h1', () => {
        const src = read('newsletter/confirm.astro');
        assert.match(
            src,
            /querySelector<HTMLElement>\('h1'\)|data-confirm-heading/,
            'no h1 handle in the confirm script',
        );
        assert.match(src, /\.textContent = outcome\.copy\.title/, 'h1 never updated from the outcome');
    });
});

describe('SCR-58: methodology exposes no internal source paths', () => {
    it('carries no backend/frontend source paths or internal API path in public copy', () => {
        const src = read('legal/methodology.astro');
        assert.doesNotMatch(src, /backend\/src\//);
        assert.doesNotMatch(src, /frontend\/src\//);
        assert.doesNotMatch(src, /\/api\/sponsor\/metrics/);
    });
});

describe('SCR-38/52: no third-party platform names in screener examples or OG explainer', () => {
    it('screener sample shortcuts name no traded platforms', () => {
        const src = read('screener/index.astro');
        assert.doesNotMatch(src, /label: '(Astro|Linear|Resend|Raycast)'/);
    });

    it('OG explainer uses generic platform wording', () => {
        const src = read('tools/og-card.astro');
        assert.doesNotMatch(src, /X, LinkedIn and Slack/);
    });
});

describe('SCR-51: inspector "Also in tools" line gets paragraph spacing', () => {
    it('the line after the limits list carries a spacing rule on this page', () => {
        const src = read('tools/inspector.astro');
        const para = src.match(/<p class="([^"]*)">\s*Also in tools:/)?.[1] ?? '';
        assert.ok(para, 'Also-in-tools paragraph not found');
        assert.match(
            src,
            new RegExp(`\\.${para.split(' ').pop()}\\s*\\{[^}]*margin-top`),
            'no margin-top rule for the cramped line',
        );
    });
});

describe('SCR-36: edit dead end offers Contact us + Submit a launch', () => {
    it('fail states reveal action links to /contact and /submit', () => {
        const src = read('edit.astro');
        assert.match(src, /data-edit-actions/, 'no actions block on the edit card');
        assert.match(src, /href="\/contact"\s*>\s*Contact us\s*</);
        assert.match(src, /href="\/submit"\s*>\s*Submit a launch\s*</);
        assert.match(
            src,
            /editActions\)\.hidden = false|editActions\.hidden = false/,
            'fail() must reveal the actions',
        );
    });
});

describe('SCR-12: topic cards show a link affordance', () => {
    it('each topic card link ends with an arrow affordance', () => {
        const src = read('topics/index.astro');
        assert.match(src, /collection-card-link[\s\S]*?aria-hidden="true">→</, 'text-only card with no affordance');
    });
});

describe('SCR-30: winner detail is full-width, not a half-width grid cell', () => {
    it('winner LaunchCard is not wrapped in the 2-col card grid', () => {
        const src = read('launches/winners/[week].astro');
        const at = src.indexOf('<LaunchCard launch={winner}');
        assert.ok(at > 0, 'winner card not found');
        assert.doesNotMatch(src.slice(Math.max(0, at - 220), at), /card-grid/, 'winner sits in a half-width grid cell');
    });
});

describe('scheduled LaunchCard: no vote capsule or comment count pre-launch', () => {
    it('the foot renders only for live launches', () => {
        const src = read('LaunchCard.astro', compDir);
        assert.match(src, /\{!scheduled && \(/, 'scheduled launches still show boost + 0 comments');
    });
});

describe('SCR-21/24: sponsored slabs compact to content height', () => {
    it('boost-slot and maker sponsor aside carry the compact padding rule', () => {
        assert.match(
            primitivesCss,
            /\.boost-slot,[\s\S]{0,80}\.sponsor-aside \{[^}]*padding:\s*var\(--space-4\)/,
            'compact slab rule missing',
        );
        assert.match(read('launches/index.astro'), /<BoostSlot \/>/);
        assert.match(read('maker/[handle].astro'), /sponsor-aside/, 'maker aside not opted into the compact rule');
    });
});
