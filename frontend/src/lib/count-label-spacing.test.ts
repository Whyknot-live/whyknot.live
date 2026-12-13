import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { buildScoreBadgeHtml } from './embed-badges';

/**
 * AUDIT-1213 M2 — count+label pairs must carry an unambiguous separator.
 *
 * The audit read "1SITE", "0PRODUCTS", "92WhyKnot score" where a number and
 * its word label sat 3-6px apart (a collapsed whitespace text node, or a
 * sub-word flex gap under an uppercase, letter-spaced label). Each pin below
 * asserts the separator mechanism at one cited site — source/DOM pins in the
 * house pattern (launch-board-tabs.test.ts), not computed-style guesses:
 *
 * - topics card: number and word are separate spans in a flex row with gap
 *   (page-scoped style in topics/index.astro, so CollectionCard's shared
 *   `.collection-count` text node is untouched).
 * - MakerCard stats: each num+label pair is a `.stat-pair` flex row with gap
 *   (component-scoped style), not a bare whitespace node between inline spans.
 * - provenance (editors-picks row): the shared `.source-line` flex gap is a
 *   full space token, so dot/label/timestamp never sit tighter than a word
 *   space; the editors-picks meta row keeps its flex gap to the Bar note.
 * - launch board tabs: `.tab` gap is at least half an em.
 * - embed badges: the gap lives in the snippet's own CSS (external embeds
 *   have no site CSS) and the snippet inner HTML carries an explicit space
 *   between the accent and muted spans.
 */

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const topics = () => read('../pages/topics/index.astro');
const makerCard = () => read('../components/MakerCard.astro');
const primitives = () => read('../styles/components/primitives.css');
const editorsPicks = () => read('../pages/editors-picks/index.astro');
const tabs = () => read('../components/LaunchBoardTabs.astro');

describe('count+label spacing (AUDIT-1213 M2)', () => {
    it('topics card: number and word are separate spans with a flex gap', () => {
        const source = topics();
        assert.match(
            source,
            /<span class="collection-num">\{topic\.live\}<\/span>\s*<span>site\{topic\.live === 1 \? '' : 's'\}<\/span>/,
            'topics count must render number and word as separate spans',
        );
        assert.match(
            source,
            /\.collection-count\s*\{[^}]*display:\s*inline-flex[^}]*gap:\s*0\.5em/,
            'topics count container must carry display:inline-flex with a 0.5em gap',
        );
    });

    it('MakerCard stats: each pair is a flex row with gap, not a whitespace node', () => {
        const source = makerCard();
        assert.match(
            source,
            /<span class="stat-pair">\s*<span class="stat-num">\{products\}<\/span>\s*<span class="stat-label">products<\/span>\s*<\/span>/,
        );
        assert.match(
            source,
            /<span class="stat-pair">\s*<span class="stat-num">\{launches\}<\/span>\s*<span class="stat-label">launches<\/span>\s*<\/span>/,
        );
        assert.match(
            source,
            /\.stat-pair\s*\{[^}]*display:\s*inline-flex[^}]*gap:\s*0\.45em/,
            'MakerCard stat pairs must carry display:inline-flex with a 0.45em gap',
        );
    });

    it('provenance: shared .source-line gap is a full space token; editors row keeps its gap', () => {
        assert.match(
            primitives(),
            /\.source-line\s*\{[^}]*display:\s*inline-flex[^}]*gap:\s*var\(--space-2\)/,
            '.source-line must use var(--space-2) flex gap (was 0.45ch, ~3.6px at text-xs)',
        );
        // The editors-picks row itself: SourceLine and the Bar note are flex
        // items of the shared .card-meta-row (gap var(--space-2)).
        assert.match(editorsPicks(), /<SourceLine source="editor" \/>/);
        assert.match(
            primitives(),
            /\.card-meta-row\s*\{[^}]*display:\s*flex[^}]*gap:\s*var\(--space-2\)/,
            '.card-meta-row must keep its flex gap between SourceLine and the Bar note',
        );
    });

    it('launch board tabs: label and count gap is at least half an em', () => {
        assert.match(
            tabs(),
            /\.tab\s*\{[^}]*gap:\s*0\.5em/,
            '.tab must carry a 0.5em gap between label and count (was 0.35em)',
        );
    });

    it('embed badge snippet: gap lives in the snippet CSS and a space sits between spans', () => {
        const html = buildScoreBadgeHtml({ slug: 'arcade-atlas', name: 'Arcade Atlas', score: 92 });
        assert.ok(html.includes('gap:8px'), 'md snippet CSS must carry gap:8px in its own <style>');
        assert.ok(
            html.includes('</span> <span class="wk-embed-muted">WhyKnot score</span>'),
            'score snippet inner HTML must carry an explicit space between accent and muted spans',
        );
        const sm = buildScoreBadgeHtml({ slug: 'arcade-atlas', name: 'Arcade Atlas', score: 92 }, { size: 'sm' });
        assert.ok(sm.includes('gap:6px'), 'sm snippet CSS must carry gap:6px');
        const lg = buildScoreBadgeHtml({ slug: 'arcade-atlas', name: 'Arcade Atlas', score: 92 }, { size: 'lg' });
        assert.ok(lg.includes('gap:10px'), 'lg snippet CSS must carry gap:10px');
    });
});
