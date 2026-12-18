import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildScoreBadgeHtml } from './embed-badges';
import { extractCssRuleBlocks, readSource, stripAstroComments, stripCssComments } from './guard-helpers';

const read = (rel: string) => readSource(import.meta.url, rel);
const topics = () => read('../pages/topics/index.astro');
const makerCard = () => read('../components/MakerCard.astro');
const primitives = () => read('../styles/components/primitives.css');
const editorsPicks = () => read('../pages/editors-picks/index.astro');
const tabs = () => read('../components/LaunchBoardTabs.astro');

const hasTopicsCountSpacing = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return (
        /<span class="collection-num">\{topic\.live\}<\/span>\s*<span>\s*site\{topic\.live === 1 \? '' : 's'\}\s*<\/span>/.test(
            clean,
        ) && /\.collection-count\s*\{[^}]*display:\s*inline-flex[^}]*gap:\s*0\.5em/.test(clean)
    );
};

const hasMakerCardStatSpacing = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return (
        /<span class="stat-pair">\s*<span class="stat-num">\{products\}<\/span>\s*<span class="stat-label">products<\/span>\s*<\/span>/.test(
            clean,
        ) &&
        /<span class="stat-pair">\s*<span class="stat-num">\{launches\}<\/span>\s*<span class="stat-label">launches<\/span>\s*<\/span>/.test(
            clean,
        ) &&
        /\.stat-pair\s*\{[^}]*display:\s*inline-flex[^}]*gap:\s*0\.45em/.test(clean)
    );
};

const hasProvenanceSpacing = (primitivesSrc: string, editorsSrc: string): boolean => {
    const cleanCss = stripCssComments(primitivesSrc);
    const sourceLine = extractCssRuleBlocks(cleanCss, /^\.source-line$/);
    const metaRow = extractCssRuleBlocks(cleanCss, /^\.card-meta-row$/);
    return (
        sourceLine.some((b) => /display:\s*inline-flex/.test(b) && /gap:\s*var\(--space-2\)/.test(b)) &&
        /<SourceLine source="editor" \/>/.test(stripAstroComments(editorsSrc)) &&
        metaRow.some((b) => /display:\s*flex/.test(b) && /gap:\s*var\(--space-2\)/.test(b))
    );
};

const hasTabLabelGap = (src: string): boolean => /\.tab\s*\{[^}]*gap:\s*0\.5em/.test(stripAstroComments(src));

describe('count+label spacing (AUDIT-1213 M2)', () => {
    it('topics card: number and word are separate spans with a flex gap', () => {
        assert.strictEqual(hasTopicsCountSpacing(topics()), true);
    });

    it('negative control: collapsing topics count gap fails the guard', () => {
        assert.strictEqual(hasTopicsCountSpacing(topics().replace('gap: 0.5em', 'gap: 0')), false);
    });

    it('MakerCard stats: each pair is a flex row with gap, not a whitespace node', () => {
        assert.strictEqual(hasMakerCardStatSpacing(makerCard()), true);
    });

    it('negative control: removing .stat-pair gap fails the guard', () => {
        assert.strictEqual(hasMakerCardStatSpacing(makerCard().replace('gap: 0.45em', 'gap: 0')), false);
    });

    it('provenance: shared .source-line gap is a full space token; editors row keeps its gap', () => {
        assert.strictEqual(hasProvenanceSpacing(primitives(), editorsPicks()), true);
    });

    it('negative control: shrinking .source-line gap back to 0.45ch fails the guard', () => {
        assert.strictEqual(
            hasProvenanceSpacing(
                '.source-line { display: inline-flex; gap: 0.45ch; } .card-meta-row { display: flex; gap: var(--space-2); }',
                '<SourceLine source="editor" />',
            ),
            false,
        );
    });

    it('launch board tabs: label and count gap is at least half an em', () => {
        assert.strictEqual(hasTabLabelGap(tabs()), true);
    });

    it('negative control: shrinking .tab gap to 0.35em fails the guard', () => {
        assert.strictEqual(hasTabLabelGap('<style>.tab { gap: 0.35em; }</style>'), false);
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
