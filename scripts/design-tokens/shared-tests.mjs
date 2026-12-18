// Shared unit tests for scripts/design-tokens/ imported by both frontend and admin test suites.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildBaseline, evaluateBaseline, formatReport } from './baseline.mjs';
import { runTokenLinter } from './cli.mjs';
import {
    extractAstroStyleBlocks,
    scanAstroLinks,
    scanCssChunk,
    scanDirectory,
} from './rules.mjs';

export function registerSharedTokenLinterTests(packageLabel) {
    describe(`design-token rule engine (${packageLabel})`, () => {
        it('flags :root redefinitions of guarded brand tokens outside tokens.css', () => {
            const css = `
                :root {
                    --color-accent: #ff0000;
                    --font-sans: "Outfit", sans-serif;
                    --custom-local: 1rem;
                }
                :root[data-theme="dark"] {
                    --color-bg: #000;
                }
            `;
            const hits = scanCssChunk(css, 'src/styles/card.css');
            const rootHits = hits.filter((h) => h.rule === 'guarded-root-tokens');
            assert.deepEqual(
                rootHits.map((h) => h.value).sort(),
                ['--color-accent', '--color-bg', '--font-sans'],
            );
        });

        it('exempts tokens.css from guarded-root, hex, color-fn, font-size, spacing, and radius rules', () => {
            const css = `
                :root {
                    --color-accent: #20c5b5;
                    --shadow-sm: 0 1px 2px rgba(0, 0, 0, 0.15);
                }
                .btn {
                    font-size: 0.95rem;
                    padding: 0.65rem 1rem;
                    border-radius: 6px;
                }
            `;
            const hits = scanCssChunk(css, 'src/styles/tokens.css');
            assert.equal(hits.length, 0);
        });

        it('flags raw #hex colors and rgb/rgba/hsl/hsla color functions outside tokens.css', () => {
            const css = `
                /* #123456 rgba(0,0,0,0.5) inside comment must be ignored */
                .card {
                    color: #fff;
                    border-color: #123456;
                    background: rgba(12, 31, 29, 0.8);
                    box-shadow: 0 2px 4px hsl(174 72% 45% / 0.2);
                    outline-color: color-mix(in srgb, var(--color-accent) 40%, transparent);
                }
            `;
            const hits = scanCssChunk(css, 'src/styles/card.css');
            assert.equal(hits.filter((h) => h.rule === 'raw-hex-color').length, 2);
            assert.equal(hits.filter((h) => h.rule === 'raw-color-function').length, 2);
        });

        it('enforces backdrop-filter allowlist (navigation.css, cookie-consent.css, dialog.css)', () => {
            const css = `.overlay { backdrop-filter: blur(8px); }`;
            assert.equal(
                scanCssChunk(css, 'src/styles/components/navigation.css').filter(
                    (h) => h.rule === 'disallowed-backdrop-filter',
                ).length,
                0,
            );
            assert.equal(
                scanCssChunk(css, 'src/styles/components/dialog.css').filter(
                    (h) => h.rule === 'disallowed-backdrop-filter',
                ).length,
                0,
            );
            assert.equal(
                scanCssChunk(css, 'src/styles/components/pages.css').filter(
                    (h) => h.rule === 'disallowed-backdrop-filter',
                ).length,
                1,
            );
        });

        it('flags disallowed font-family declarations and allows brand/system stacks', () => {
            const css = `
                .ok-1 { font-family: var(--font-sans); }
                .ok-2 { font-family: "Bebas Neue", "Outfit", sans-serif; }
                .ok-3 { font-family: var(--font-mono, ui-monospace, monospace); }
                .bad-1 { font-family: 'Inter', var(--font-sans); }
                .bad-2 { font-family: var(--font-sans, "Plus Jakarta Sans", sans-serif); }
            `;
            const hits = scanCssChunk(css, 'src/styles/type.css').filter(
                (h) => h.rule === 'disallowed-font-family',
            );
            assert.equal(hits.length, 2);
            assert.equal(hits[0].value, 'inter');
            assert.equal(hits[1].value, 'plus jakarta sans');
        });

        it('flags disallowed Google Fonts families in .astro <link> tags', () => {
            const astro = `
                <head>
                    <!-- <link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet" /> -->
                    <link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Outfit:wght@400;600&family=Caveat&display=swap" rel="stylesheet" />
                    <link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Inter:wght@400;700&display=swap" rel="stylesheet" />
                </head>
            `;
            const hits = scanAstroLinks(astro, 'src/layouts/AdminLayout.astro');
            assert.equal(hits.length, 1);
            assert.equal(hits[0].rule, 'disallowed-google-fonts');
            assert.equal(hits[0].value, 'Inter');
        });

        it('flags literal font-size values while allowing var(--text-*) and control tokens', () => {
            const css = `
                .ok-1 { font-size: var(--text-base); }
                .ok-2 { font-size: var(--input-font-size-sm); }
                .ok-3 { font-size: var(--chip-font-size); }
                .ok-4 { font-size: inherit; }
                .bad-1 { font-size: 0.9rem; }
                .bad-2 { font-size: 14px; }
                .bad-3 { font-size: clamp(1rem, 2vw, 1.5rem); }
            `;
            const hits = scanCssChunk(css, 'src/styles/type.css').filter(
                (h) => h.rule === 'literal-font-size',
            );
            assert.equal(hits.length, 3);
        });

        it('flags off-4px spacing on margin, padding, and gap while allowing 4px multiples and tokens', () => {
            const css = `
                .ok-1 { padding: var(--space-4) var(--space-1-5); }
                .ok-2 { margin: 0 auto 1.5rem; }
                .ok-3 { gap: 8px 12px; }
                .ok-4 { padding-inline: 0.25rem; }
                .bad-1 { padding: 5px 8px; }
                .bad-2 { gap: 0.35rem; }
                .bad-3 { margin-top: 10px; }
            `;
            const hits = scanCssChunk(css, 'src/styles/layout.css').filter(
                (h) => h.rule === 'off-grid-spacing',
            );
            assert.equal(hits.length, 3);
        });

        it('flags raw border-radius values while allowing var(--radius-*) and structural keywords', () => {
            const css = `
                .ok-1 { border-radius: var(--radius-lg); }
                .ok-2 { border-radius: var(--radius-lg) var(--radius-lg) 0 0; }
                .ok-3 { border-radius: 50%; }
                .ok-4 { border-radius: 999px; }
                .ok-5 { border-radius: 9999px; }
                .ok-6 { border-radius: var(--input-radius); }
                .bad-1 { border-radius: 10px; }
                .bad-2 { border-radius: 0 0 1.5rem 1.5rem; }
                .bad-3 { border-top-left-radius: 0.75rem; }
            `;
            const hits = scanCssChunk(css, 'src/styles/card.css').filter(
                (h) => h.rule === 'raw-border-radius',
            );
            assert.equal(hits.length, 3);
        });

        it('extracts and scans <style> blocks inside .astro files', () => {
            const astro = `---\nconst x = 1;\n---\n<div>Hi</div>\n<style>\n.box { padding: 5px; border-radius: 7px; }\n</style>\n`;
            const blocks = extractAstroStyleBlocks(astro);
            assert.equal(blocks.length, 1);
            assert.equal(blocks[0].lineOffset, 4);
            const hits = scanCssChunk(blocks[0].text, 'src/components/Box.astro', {
                lineOffset: blocks[0].lineOffset,
            });
            assert.deepEqual(
                hits.map((h) => h.rule).sort(),
                ['off-grid-spacing', 'raw-border-radius'],
            );
            assert.equal(hits[0].line, 6);
        });
    });

    describe(`design-token ratcheting baseline (${packageLabel})`, () => {
        it('passes when counts match baseline, fails on increase, new file, or stale ceiling', () => {
            const baseline = buildBaseline({
                'src/styles/legacy.css': { 'raw-color-function': 2 },
            });

            // Exact match -> pass
            const passEval = evaluateBaseline({
                violations: [
                    { rule: 'raw-color-function', file: 'src/styles/legacy.css', line: 2, value: 'rgba(...)' },
                    { rule: 'raw-color-function', file: 'src/styles/legacy.css', line: 5, value: 'rgba(...)' },
                ],
                countsByFile: { 'src/styles/legacy.css': { 'raw-color-function': 2 } },
                baseline,
            });
            assert.equal(passEval.ok, true);

            // Exceeded ceiling -> fail
            const exceedEval = evaluateBaseline({
                violations: [
                    { rule: 'raw-color-function', file: 'src/styles/legacy.css', line: 2, value: 'rgba(...)' },
                    { rule: 'raw-color-function', file: 'src/styles/legacy.css', line: 5, value: 'rgba(...)' },
                    { rule: 'raw-color-function', file: 'src/styles/legacy.css', line: 9, value: 'rgba(...)' },
                ],
                countsByFile: { 'src/styles/legacy.css': { 'raw-color-function': 3 } },
                baseline,
            });
            assert.equal(exceedEval.ok, false);
            assert.equal(exceedEval.exceeded.length, 1);
            assert.equal(exceedEval.exceeded[0].delta, 1);

            // New file with violation -> fail
            const newFileEval = evaluateBaseline({
                violations: [
                    { rule: 'raw-color-function', file: 'src/styles/legacy.css', line: 2, value: 'rgba(...)' },
                    { rule: 'raw-color-function', file: 'src/styles/legacy.css', line: 5, value: 'rgba(...)' },
                    { rule: 'literal-font-size', file: 'src/styles/new.css', line: 3, value: '13px' },
                ],
                countsByFile: {
                    'src/styles/legacy.css': { 'raw-color-function': 2 },
                    'src/styles/new.css': { 'literal-font-size': 1 },
                },
                baseline,
            });
            assert.equal(newFileEval.ok, false);
            assert.equal(newFileEval.exceeded.length, 1);
            assert.equal(newFileEval.exceeded[0].file, 'src/styles/new.css');

            // Stale ceiling (legacy violation removed) -> fail with ratchet prompt
            const staleEval = evaluateBaseline({
                violations: [
                    { rule: 'raw-color-function', file: 'src/styles/legacy.css', line: 2, value: 'rgba(...)' },
                ],
                countsByFile: { 'src/styles/legacy.css': { 'raw-color-function': 1 } },
                baseline,
            });
            assert.equal(staleEval.ok, false);
            assert.equal(staleEval.stale.length, 1);
            assert.equal(staleEval.stale[0].delta, 1);
            const report = formatReport(staleEval, {
                packageName: packageLabel,
                updateCommand: 'bun scripts/check-tokens.mjs --update-baseline',
            }).join('\n');
            assert.match(report, /--update-baseline/);
        });

        it('never allows guarded-root-tokens to be baselined', () => {
            const baseline = buildBaseline({
                'src/styles/bad.css': { 'guarded-root-tokens': 1, 'raw-color-function': 1 },
            });
            assert.equal(baseline.files['src/styles/bad.css']['guarded-root-tokens'], undefined);

            const evalResult = evaluateBaseline({
                violations: [
                    { rule: 'guarded-root-tokens', file: 'src/styles/bad.css', line: 2, value: '--color-accent' },
                    { rule: 'raw-color-function', file: 'src/styles/bad.css', line: 4, value: 'rgba(...)' },
                ],
                countsByFile: {
                    'src/styles/bad.css': { 'guarded-root-tokens': 1, 'raw-color-function': 1 },
                },
                baseline,
            });
            assert.equal(evalResult.ok, false);
            assert.equal(evalResult.unbaselinedFailures.length, 1);
        });

        it('supports end-to-end --update-baseline ratcheting in a temp workspace', () => {
            const root = mkdtempSync(join(tmpdir(), 'whyknot-tokens-test-'));
            try {
                const srcDir = join(root, 'src', 'styles');
                mkdirSync(srcDir, { recursive: true });
                const cssPath = join(srcDir, 'demo.css');
                const baselinePath = join(root, 'token-baseline.json');

                writeFileSync(cssPath, '.a { padding: 5px; border-radius: 7px; }\n', 'utf8');

                // Initially fails against empty baseline
                const first = runTokenLinter({
                    srcDir: join(root, 'src'),
                    packageRoot: root,
                    baselinePath,
                    packageName: 'test-pkg',
                    argv: [],
                });
                assert.equal(first.exitCode, 1);

                // --update-baseline records counts
                const updated = runTokenLinter({
                    srcDir: join(root, 'src'),
                    packageRoot: root,
                    baselinePath,
                    packageName: 'test-pkg',
                    argv: ['--update-baseline'],
                });
                assert.equal(updated.exitCode, 0);
                const saved = JSON.parse(readFileSync(baselinePath, 'utf8'));
                assert.deepEqual(saved.files['src/styles/demo.css'], {
                    'off-grid-spacing': 1,
                    'raw-border-radius': 1,
                });

                // Passes now
                const passRun = runTokenLinter({
                    srcDir: join(root, 'src'),
                    packageRoot: root,
                    baselinePath,
                    packageName: 'test-pkg',
                    argv: [],
                });
                assert.equal(passRun.exitCode, 0);

                // Fixing one violation triggers stale ratchet check
                writeFileSync(cssPath, '.a { padding: var(--space-2); border-radius: 7px; }\n', 'utf8');
                const staleRun = runTokenLinter({
                    srcDir: join(root, 'src'),
                    packageRoot: root,
                    baselinePath,
                    packageName: 'test-pkg',
                    argv: [],
                });
                assert.equal(staleRun.exitCode, 1);
                assert.equal(staleRun.evaluation.stale.length, 1);

                // Ratcheting down via --update-baseline lowers ceiling and passes again
                const ratcheted = runTokenLinter({
                    srcDir: join(root, 'src'),
                    packageRoot: root,
                    baselinePath,
                    packageName: 'test-pkg',
                    argv: ['--update-baseline'],
                });
                assert.equal(ratcheted.exitCode, 0);
                const lowered = JSON.parse(readFileSync(baselinePath, 'utf8'));
                assert.deepEqual(lowered.files['src/styles/demo.css'], {
                    'raw-border-radius': 1,
                });

                // Re-scan verifies counts dropped cleanly
                const scan = scanDirectory({ srcDir: join(root, 'src'), packageRoot: root });
                assert.equal(scan.violations.length, 1);
            } finally {
                rmSync(root, { recursive: true, force: true });
            }
        });
    });
}
