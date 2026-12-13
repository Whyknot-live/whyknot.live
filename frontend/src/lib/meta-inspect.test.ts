import { describe, it } from 'node:test';
import assert from 'node:assert';
import { inspectHtml, looksLikeHtml } from './meta-inspect';

const GOOD = `<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <title>WhyKnot - websites worth finding</title>
    <meta name="description" content="A hand-curated directory of websites with honest technical screening and verified launches behind every listing." />
    <link rel="canonical" href="https://www.whyknot.live/sites/linear" />
    <meta name="robots" content="index,follow" />
    <meta property="og:title" content="Linear on WhyKnot" />
    <meta property="og:image" content="https://www.whyknot.live/images/og/linear.png" />
    <link rel="describedby" href="https://www.whyknot.live/llms.txt" />
    <link rel="alternate" type="text/markdown" href="https://www.whyknot.live/sites/linear.md" />
</head>
<body><link rel="describedby" href="https://example.com/llms.txt" /></body>
</html>`;

function stateOf(report: ReturnType<typeof inspectHtml>, code: string): string {
    const check = report.checks.find((entry) => entry.code === code);
    assert.ok(check, `missing check ${code}`);
    return check.state;
}

describe('inspectHtml', () => {
    it('runs exactly eight checks and passes a complete head', () => {
        const report = inspectHtml(GOOD);
        assert.strictEqual(report.checks.length, 8);
        assert.deepStrictEqual(report.counts, { pass: 8, warn: 0, fail: 0 });
        assert.strictEqual(report.facts.canonical, 'https://www.whyknot.live/sites/linear');
        // The <link> in the body must not be read once </head> has been reached.
        assert.strictEqual(report.facts.describedBy, 'https://www.whyknot.live/llms.txt');
    });

    it('fails missing title and description, and reports them as null facts', () => {
        const report = inspectHtml('<html><head><meta charset="utf-8"></head></html>');
        assert.strictEqual(report.facts.title, null);
        assert.strictEqual(stateOf(report, 'TITLE'), 'fail');
        assert.strictEqual(stateOf(report, 'DESCRIPTION'), 'fail');
        assert.strictEqual(stateOf(report, 'ROBOTS'), 'pass');
    });

    it('fails a robots meta that keeps the page out of search', () => {
        assert.strictEqual(stateOf(inspectHtml('<head><meta name="robots" content="none"></head>'), 'ROBOTS'), 'fail');
        assert.strictEqual(
            stateOf(inspectHtml('<head><meta name="robots" content="noindex, nofollow"></head>'), 'ROBOTS'),
            'fail',
        );
    });

    it('warns on a relative og:image and a canonical that is not absolute', () => {
        const report = inspectHtml(
            '<head><meta property="og:image" content="/og.png"><link rel="canonical" href="/sites/linear"></head>',
        );
        assert.strictEqual(stateOf(report, 'OG_IMAGE'), 'warn');
        assert.strictEqual(stateOf(report, 'CANONICAL'), 'warn');
    });

    it('decodes entities and reads tags with any attribute order', () => {
        const report = inspectHtml(
            '<head><title>Tom &amp; Jerry &#8212; cartoons</title><meta content="A long enough description for the range check to pass without warnings." name="description"></head>',
        );
        assert.strictEqual(report.facts.title, 'Tom & Jerry \u2014 cartoons');
        assert.strictEqual(
            report.facts.description,
            'A long enough description for the range check to pass without warnings.',
        );
    });

    it('drops an out-of-range entity instead of throwing on pasted HTML', () => {
        const report = inspectHtml('<head><title>A &#x110000; title with enough length</title></head>');
        assert.strictEqual(report.facts.title, 'A title with enough length');
    });
});

describe('looksLikeHtml', () => {
    it('tells a page source from an llms.txt file', () => {
        assert.strictEqual(looksLikeHtml(GOOD), true);
        assert.strictEqual(looksLikeHtml('<html>'), true);
        assert.strictEqual(looksLikeHtml('# WhyKnot\n\n> Summary.\n'), false);
        assert.strictEqual(looksLikeHtml('\uFEFF<!doctype html>'), true);
    });
});
