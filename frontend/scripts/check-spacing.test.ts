import { describe, expect, test } from 'bun:test';
import { extractAstroStyleChunks, findOffGridSpacing } from './check-spacing-lib';

describe('strict spacing lint guard', () => {
    test('flags synthetic off-grid rem and px literals with file, line, and value', () => {
        const css = [
            '.card {',
            '    padding: 0.6rem;',
            '    gap: 5px;',
            '}',
        ].join('\n');

        const hits = findOffGridSpacing('src/styles/components/example.css', css);
        expect(hits).toHaveLength(2);
        expect(hits[0]).toMatchObject({
            file: 'src/styles/components/example.css',
            line: 2,
            property: 'padding',
            value: '0.6rem',
            offending: ['0.6rem'],
        });
        expect(hits[1]).toMatchObject({
            file: 'src/styles/components/example.css',
            line: 3,
            property: 'gap',
            value: '5px',
            offending: ['5px'],
        });
    });

    test('allows 4px-grid literals, --space-* tokens, 0, auto, and em typographic offsets', () => {
        const css = [
            '.ok {',
            '    padding: var(--space-1-5) var(--space-3);',
            '    margin: 0 auto 1rem;',
            '    margin-top: 0.25rem;',
            '    padding-left: 8px;',
            '    margin-right: 0.08em;',
            '    gap: 0.5ch;',
            '}',
        ].join('\n');

        expect(findOffGridSpacing('src/styles/components/ok.css', css)).toHaveLength(0);
    });

    test('allows documented hairline overlap on .tab in primitives.css only', () => {
        const allowed = '.tab {\n    margin-bottom: -1px;\n    padding: var(--space-2-5) var(--space-3-5);\n}';
        expect(findOffGridSpacing('src/styles/components/primitives.css', allowed)).toHaveLength(0);

        const disallowedSelector = '.other {\n    margin-bottom: -1px;\n}';
        expect(findOffGridSpacing('src/styles/components/primitives.css', disallowedSelector)).toHaveLength(1);

        const disallowedFile = '.tab {\n    margin-bottom: -1px;\n}';
        expect(findOffGridSpacing('src/styles/components/hero.css', disallowedFile)).toHaveLength(1);
    });

    test('skips tokens.css definitions', () => {
        const tokens = ':root { --space-0-5: 0.125rem; }\n.demo { padding: 0.6rem; }';
        expect(findOffGridSpacing('src/styles/tokens.css', tokens)).toHaveLength(0);
    });

    test('checks style blocks inside .astro files with accurate line numbers', () => {
        const astro = [
            '---',
            'const x = 1;',
            '---',
            '<div class="box">hi</div>',
            '<style>',
            '.box {',
            '    padding: 0.6rem;',
            '}',
            '</style>',
        ].join('\n');

        const chunks = extractAstroStyleChunks(astro);
        expect(chunks).toHaveLength(1);
        const hits = findOffGridSpacing('src/pages/sample.astro', chunks[0].text, {
            baseLine: chunks[0].baseLine,
        });
        expect(hits).toHaveLength(1);
        expect(hits[0].line).toBe(7);
        expect(hits[0].offending).toEqual(['0.6rem']);
    });
});
