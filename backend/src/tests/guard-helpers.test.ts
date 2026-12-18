import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    extractAllCallExpressions,
    extractBalancedBlock,
    extractBlock,
    extractCallExpression,
    extractCollectionArgs,
    extractCollectionStatements,
    extractCssRuleBlocks,
    stripAstroComments,
    stripCssComments,
    stripJsComments,
} from './guard-helpers';

describe('guard-helpers (backend)', () => {
    it('stripJsComments removes line and block comments while keeping strings, URLs, and line count', () => {
        const input = [
            "const url = 'https://example.com//keep'",
            '// collection("waitlist")',
            '/* apiLogger.info(apiKey)\n   second line */',
            'const ok = true',
        ].join('\n');
        const stripped = stripJsComments(input);
        assert.strictEqual(stripped.split('\n').length, input.split('\n').length);
        assert.ok(stripped.includes('https://example.com//keep'));
        assert.strictEqual(stripped.includes('waitlist'), false);
        assert.strictEqual(stripped.includes('apiKey'), false);
        assert.ok(stripped.includes('const ok = true'));
    });

    it('stripCssComments removes CSS comments while preserving strings and line count', () => {
        const input = '.a { content: "/* keep */"; /* drop\nline */ display: none; }';
        const stripped = stripCssComments(input);
        assert.strictEqual(stripped.split('\n').length, input.split('\n').length);
        assert.ok(stripped.includes('"/* keep */"'));
        assert.strictEqual(stripped.includes('drop'), false);
        assert.ok(stripped.includes('display: none;'));
    });

    it('stripAstroComments strips frontmatter, HTML, JSX, script, and style comments', () => {
        const input = [
            '---',
            '// noindex in frontmatter comment',
            'const title = "ok"',
            '---',
            '<!-- <Layout noindex /> -->',
            '{/* noindex in jsx comment */}',
            '<Layout />',
            '<script>// secret\nconst x = 1;</script>',
            '<style>/* position: fixed; */ .a { color: red; }</style>',
        ].join('\n');
        const stripped = stripAstroComments(input);
        assert.strictEqual(stripped.split('\n').length, input.split('\n').length);
        assert.strictEqual(stripped.includes('noindex'), false);
        assert.strictEqual(stripped.includes('secret'), false);
        assert.strictEqual(stripped.includes('position: fixed'), false);
        assert.ok(stripped.includes('<Layout />'));
        assert.ok(stripped.includes('const x = 1;'));
    });

    it('extractBalancedBlock and extractCallExpression handle nested parentheses and strings', () => {
        const src =
            "mailRouter.post('/mail/send', async (c) => { console.log(String(apiKey)); return c.json({ ok: true }) })\nconst tail = 'outside'";
        const route = extractCallExpression(src, "mailRouter.post('/mail/send'");
        assert.ok(route);
        assert.ok(route.includes('String(apiKey)'));
        assert.strictEqual(route.includes('outside'), false);
        assert.strictEqual(extractBalancedBlock('({a: ")"})', 0, '(', ')'), '({a: ")"})');
    });

    it('extractAllCallExpressions captures nested call arguments like console.log(String(apiKey))', () => {
        const src = 'console.log(String(apiKey)); apiLogger.warn("x", { k: redact(apiKey) })';
        const calls = extractAllCallExpressions(src, /\b(?:console\.(?:log|warn|error)|apiLogger\.[a-zA-Z]+)\s*\(/g);
        assert.strictEqual(calls.length, 2);
        assert.ok(calls[0].includes('apiKey'));
        assert.ok(calls[1].includes('apiKey'));
    });

    it('extractCollectionArgs captures single, double, template, and identifier arguments', () => {
        const src = `
            db.collection('launches')
            db.collection("waitlist")
            db.collection(\`payments\`)
            db.collection(CUSTOM_COL)
            db.collection<Doc>('sites')
            // db.collection('ignored')
        `;
        assert.deepStrictEqual(extractCollectionArgs(src), [
            "'launches'",
            '"waitlist"',
            '`payments`',
            'CUSTOM_COL',
            "'sites'",
        ]);
    });

    it('extractCollectionStatements isolates only the target collection index calls', () => {
        const src = `
            await db.collection('mail_messages').createIndex({ messageKey: 1 }, { unique: true })
            await db.collection('screener_reports').createIndex({ scanId: 1 }, { unique: true })
            await db.collection('waitlist').createIndex({ createdAt: 1 }, { expireAfterSeconds: 10 })
        `;
        const screenerStmts = extractCollectionStatements(src, 'screener_reports');
        assert.strictEqual(screenerStmts.length, 1);
        assert.strictEqual(screenerStmts[0].includes('expireAfterSeconds'), false);
        assert.ok(screenerStmts[0].includes('scanId'));
    });

    it('extractBlock and extractCssRuleBlocks return scoped blocks', () => {
        assert.strictEqual(
            extractBlock('export function f() { return { a: 1 } }\nconst z = 2', 'export function f'),
            'export function f() { return { a: 1 } }',
        );
        const rules = extractCssRuleBlocks('.foo { color: red; } .bar { color: blue; }', /^\.foo$/);
        assert.deepStrictEqual(rules, ['.foo { color: red; }']);
    });
});
