import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    extractAllCallExpressions,
    extractBalancedBlock,
    extractBlock,
    extractCallExpression,
    extractCssRuleBlocks,
    isGuardedByCondition,
    stripAstroComments,
    stripCssComments,
    stripJsComments,
} from './guard-helpers';

describe('guard-helpers (frontend)', () => {
    it('stripJsComments removes comments while preserving strings and line breaks', () => {
        const input = "const u = 'https://a.test//ok'\n// bad\n/* block\ncomment */\nconst v = 1";
        const out = stripJsComments(input);
        assert.strictEqual(out.split('\n').length, input.split('\n').length);
        assert.ok(out.includes('https://a.test//ok'));
        assert.strictEqual(out.includes('bad'), false);
        assert.strictEqual(out.includes('block'), false);
    });

    it('stripAstroComments strips comments across frontmatter, markup, script, and style', () => {
        const input = [
            '---',
            '// noindex',
            'const a = 1',
            '---',
            '<!-- noindex -->',
            '{/* noindex */}',
            '<Layout title="Home" />',
            '<script>// noindex\nconsole.log(1)</script>',
            '<style>/* noindex */ .x { display: block; }</style>',
        ].join('\n');
        const out = stripAstroComments(input);
        assert.strictEqual(out.split('\n').length, input.split('\n').length);
        assert.strictEqual(out.includes('noindex'), false);
        assert.ok(out.includes('<Layout title="Home" />'));
    });

    it('stripCssComments and extractCssRuleBlocks ignore commented rules and preserve balanced bodies', () => {
        const css =
            '/* .a { resize: both; } */\n.a { resize: none; }\n@media (min-width: 768px) { .a { width: 10px; } }';
        assert.strictEqual(stripCssComments(css).includes('resize: both'), false);
        const rules = extractCssRuleBlocks(css, /^\.a$/);
        assert.strictEqual(rules.length, 2);
        assert.ok(rules[0].includes('resize: none'));
        assert.ok(rules[1].includes('width: 10px'));
    });

    it('isGuardedByCondition distinguishes guarded render() from unbranched render()', () => {
        const earlyReturn = `
            if (cached) {
                const parsed = JSON.parse(cached);
                if (!isRenderableAudit(parsed, scanId)) {
                    showEmpty();
                    return;
                }
                render(parsed, persisted);
            }
        `;
        assert.strictEqual(
            isGuardedByCondition(earlyReturn, 'isRenderableAudit(parsed, scanId)', /\brender\s*\(\s*parsed\b/),
            true,
        );

        const positiveBranch = `
            if (isRenderableAudit(parsed, scanId)) {
                render(parsed, persisted);
            }
        `;
        assert.strictEqual(
            isGuardedByCondition(positiveBranch, 'isRenderableAudit(parsed, scanId)', /\brender\s*\(\s*parsed\b/),
            true,
        );

        const unbranched = `
            if (isRenderableAudit(parsed, scanId)) {
                console.log('checked');
            }
            render(parsed, persisted);
        `;
        assert.strictEqual(
            isGuardedByCondition(unbranched, 'isRenderableAudit(parsed, scanId)', /\brender\s*\(\s*parsed\b/),
            false,
        );

        const missingReturn = `
            if (!isRenderableAudit(parsed, scanId)) {
                showEmpty();
            }
            render(parsed, persisted);
        `;
        assert.strictEqual(
            isGuardedByCondition(missingReturn, 'isRenderableAudit(parsed, scanId)', /\brender\s*\(\s*parsed\b/),
            false,
        );
    });

    it('extractBalancedBlock, extractBlock, extractCallExpression, and extractAllCallExpressions work cleanly', () => {
        assert.strictEqual(extractBalancedBlock('{ a: { b: 1 } } tail', 0, '{', '}'), '{ a: { b: 1 } }');
        assert.strictEqual(
            extractBlock('function foo() { return 1 }\nfunction bar() {}', 'function foo'),
            'function foo() { return 1 }',
        );
        assert.strictEqual(extractCallExpression('foo(bar(1)) + baz(2)', 'foo('), 'foo(bar(1))');
        assert.deepStrictEqual(extractAllCallExpressions('a(1); a(b(2))', /\ba\s*\(/g), ['a(1)', 'a(b(2))']);
    });
});
