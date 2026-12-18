import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractAstroStyleChunks, findOffGridSpacing } from './check-spacing-lib';

describe('admin strict spacing lint guard', () => {
    it('flags synthetic off-grid rem and px literals with file, line, and value', () => {
        const css = '.panel {\n  padding: 0.6rem;\n  gap: 2px;\n}';
        const hits = findOffGridSpacing('src/styles/admin.css', css);
        assert.equal(hits.length, 2);
        assert.deepEqual(hits[0], {
            file: 'src/styles/admin.css',
            line: 2,
            property: 'padding',
            value: '0.6rem',
            offending: ['0.6rem'],
        });
        assert.deepEqual(hits[1], {
            file: 'src/styles/admin.css',
            line: 3,
            property: 'gap',
            value: '2px',
            offending: ['2px'],
        });
    });

    it('allows --space-* tokens, 4px multiples, 0, auto, and em offsets', () => {
        const css = [
            '.panel {',
            '  padding: var(--space-1-5) var(--space-3);',
            '  margin: 0 auto 1.5rem;',
            '  gap: 4px;',
            '  margin-left: 0.25em;',
            '}',
        ].join('\n');
        assert.equal(findOffGridSpacing('src/styles/admin.css', css).length, 0);
    });

    it('checks Astro <style> blocks with accurate line numbers', () => {
        const astro = '<div />\n<style>\n.card { padding: 0.6rem; }\n</style>';
        const chunks = extractAstroStyleChunks(astro);
        assert.equal(chunks.length, 1);
        const hits = findOffGridSpacing('src/pages/dashboard.astro', chunks[0].text, {
            baseLine: chunks[0].baseLine,
        });
        assert.equal(hits.length, 1);
        assert.equal(hits[0].line, 3);
    });
});
