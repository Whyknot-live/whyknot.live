/**
 * AUDIT-1213 step-6 re-score round 3, cluster A (SCR-04/05/25/33 still <6):
 * source pins. House pattern (fix-r2-boards.test.ts): seams build fine when
 * the fix is absent, so only a test reading the source shape holds them.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pagesDir = new URL('../pages/', import.meta.url);
const compDir = new URL('../components/', import.meta.url);
const stylesDir = new URL('../styles/', import.meta.url);
const read = (rel: string, base = pagesDir) => readFileSync(new URL(rel, base), 'utf8');

function ruleBody(source: string, selector: string): string {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return source.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
}

const primitivesCss = read('components/primitives.css', stylesDir);

describe('SCR-04/05 alt-node name never runs under the ring', () => {
    const body = ruleBody(primitivesCss, '.alt-node-name');
    it('name wraps a long one-word name inside its flex share', () => {
        assert.match(
            body,
            /flex:\s*1\s+1\s+100%/,
            'name takes its own line so words stay whole and the ring drops clear below',
        );
        assert.match(body, /min-width:\s*0/);
        assert.match(
            body,
            /overflow-wrap:\s*anywhere/,
            'a one-word name wider than the card must break instead of overflowing under the ring',
        );
        assert.match(
            ruleBody(primitivesCss, '.alt-node-header'),
            /flex-wrap:\s*wrap/,
            'header must wrap the ring onto its own line',
        );
    });
    it('the ring keeps a fixed share beside the name', () => {
        const ring = ruleBody(primitivesCss, '.alt-node-header > :last-child');
        assert.match(ring, /flex:\s*0\s+0\s+auto/, 'ring must not shrink or be overlapped');
    });
    it('negative control: the pre-fix name rule fails the wrap pin', () => {
        const fixture = '.alt-node-name { font-weight: 600; font-size: var(--text-sm); min-width: 0; }';
        assert.doesNotMatch(fixture, /overflow-wrap:\s*anywhere/);
    });
    it('the name span carries a title so a wrapped name stays readable whole', () => {
        const graph = read('AlternativesGraph.astro', compDir);
        assert.match(graph, /class="alt-node-name" title=\{row\.site\.name\}/);
    });
});

describe('SCR-04/33 empty screenshot viewer is a compact panel, not a 16/6 slab', () => {
    it('the empty viewer tile compacts below the 16/6 geometry', () => {
        const m = ruleBody(primitivesCss, '.shot-viewer-empty .site-shot.is-placeholder').match(
            /aspect-ratio:\s*16 \/ (\d+(?:\.\d+)?)/,
        );
        assert.ok(m, 'empty viewer needs its own compact aspect-ratio');
        assert.ok(Number(m[1]) <= 3.5, `empty viewer aspect 16/${m[1]} still dominates the hero`);
    });
    it('the launch-media placeholder takes the same compact geometry', () => {
        const m = ruleBody(primitivesCss, '.launch-media .site-shot.is-placeholder').match(
            /aspect-ratio:\s*16 \/ (\d+(?:\.\d+)?)/,
        );
        assert.ok(m, 'launch placeholder needs its compact aspect-ratio');
        assert.ok(Number(m[1]) <= 3.5);
    });
    it('the real-capture branch is untouched (16/9 base tile)', () => {
        assert.match(ruleBody(primitivesCss, '.site-shot'), /aspect-ratio:\s*16 \/ 9/);
    });
    it('negative control: the 16/6 empty tile fails the compact pin', () => {
        const fixture = '.shot-viewer-empty .site-shot.is-placeholder { aspect-ratio: 16 / 6; }';
        const m = fixture.match(/aspect-ratio:\s*16 \/ (\d+(?:\.\d+)?)/);
        assert.ok(m && Number(m[1]) > 3.5);
    });
});

describe('SCR-04 maker reply forms collapse behind a Reply toggle', () => {
    const src = read('SiteReviews.astro', compDir);
    it('each reply form starts hidden behind its toggle', () => {
        assert.match(src, /data-maker-reply-toggle/, 'a Reply toggle must gate the form');
        assert.match(src, /form\.hidden = true/, 'reply form must start collapsed');
        assert.match(src, /aria-expanded/, 'toggle must announce its state');
    });
    it('negative control: the always-open stacked forms fail', () => {
        const fixture = 'form.append(label, field, send); node.append(form);';
        assert.doesNotMatch(fixture, /form\.hidden = true/);
    });
    it('star ratings use the custom svg star, never text glyphs', () => {
        assert.doesNotMatch(src, /[★☆]/, 'text star glyphs must leave SiteReviews');
        assert.match(src, /<svg[^>]*viewBox="0 0 24 24"/, 'stars must paint as svg icons');
    });
    it('negative control: the glyph repeat fails the icon pin', () => {
        const fixture = "const stars = '★'.repeat(review.rating)";
        assert.match(fixture, /[★☆]/);
    });
});

describe('SCR-04 audit history is one compact line, not an oversized slab', () => {
    const src = read('sites/[slug].astro');
    it('the audit-history section carries no EmptyState slab', () => {
        const at = src.indexOf('profile-history');
        assert.ok(at > 0);
        assert.doesNotMatch(src.slice(at, at + 600), /<EmptyState/, 'audit history must compact to a line');
        assert.match(src.slice(at, at + 600), /Initial baseline verified/);
    });
});

describe('SCR-25 week rows keep a proper three-column grid', () => {
    it('the two-column rule excludes position rows as well as rank rows', () => {
        assert.doesNotMatch(
            primitivesCss,
            /\.launch-row:not\(\[data-rank\]\)\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto/,
            'stale 2-col rule still fragments position rows',
        );
        assert.match(
            primitivesCss,
            /\.launch-row:not\(\[data-rank\]\):not\(\[data-position\]\)\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto/,
            'no-numeral rows (month) keep the 2-col contract',
        );
    });
    it('position rows carry data-position so the grid contract sees them', () => {
        const row = read('LaunchRow.astro', compDir);
        assert.match(row, /data-position=\{position\}/);
    });
    it('today/rising rank rows are byte-unchanged in contract', () => {
        const row = read('LaunchRow.astro', compDir);
        assert.match(row, /data-rank=\{rank\}/);
        assert.match(ruleBody(primitivesCss, '.launch-row'), /grid-template-columns:\s*auto minmax\(0, 1fr\) auto/);
    });
    it('negative control: data-rank alone fails the position pin', () => {
        const fixture = '<li class="launch-row spot-card" data-rank={rank}>';
        assert.doesNotMatch(fixture, /data-position=\{position\}/);
    });
});

describe('SCR-33 numeral measures are labelled honestly on both screens', () => {
    it('the board position numeral names its newest-first measure', () => {
        const row = read('LaunchRow.astro', compDir);
        assert.match(row, /aria-label=\{`Position \$\{position\}[^`]*newest-first/, 'position must say what it counts');
        assert.match(row, /title=/, 'position numeral carries a visible-measure title');
    });
    it('the detail fact names the backing-velocity measure, not a bare Week rank', () => {
        const detail = read('launches/[slug].astro');
        assert.match(detail, /Week backing rank/, 'detail must label the decayed-velocity measure honestly');
    });
    it('negative control: the bare Week rank label fails', () => {
        const fixture = "{ label: 'Week rank', value: `#${context.weekRank} of ${context.weekTotal}` }";
        assert.doesNotMatch(fixture, /Week backing rank/);
    });
    it('the Maker section spans the full row instead of a half-width void', () => {
        const detail = read('launches/[slug].astro');
        const at = detail.indexOf('id="launch-maker"');
        assert.match(detail.slice(at, at + 700), /data-cols="1"/, 'single MakerCard must span the row');
    });
});

describe('MakerCard shows the handle once (never duplicated)', () => {
    const card = read('MakerCard.astro', compDir);
    it('no @{handle} text line repeats beside the name link', () => {
        assert.doesNotMatch(card, /@\{handle\}/, 'handle text line duplicates the name link target');
    });
    it('the name still links to the maker profile', () => {
        assert.match(card, /href=\{`\/maker\/\$\{handle\}`\}/);
    });
});

describe('SCR-05 alternatives page closes with a next step and data-only chips', () => {
    it('the page carries a next-step row from existing links', () => {
        const src = read('alternatives/[slug].astro');
        assert.match(src, /alt-page-next/, 'next-step row class');
        assert.match(src, /href="\/discover"/, 'browse-all next step reuses the graph\u2019s own link');
    });
    it('cards carry category/shared chips from row data only', () => {
        const graph = read('AlternativesGraph.astro', compDir);
        assert.match(graph, /row\.site\.category/, 'category chip reads the row field');
        assert.match(graph, /row\.shared/, 'stack chips read the shared-tools field already on the row');
    });
});
