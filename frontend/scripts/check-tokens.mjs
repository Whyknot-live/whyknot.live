// Guards the single-source token architecture and DESIGN.md rules for frontend/.
// Delegates scanning and ratcheting baseline checks to scripts/design-tokens/,
// and enforces pure-token & route-scope CSS regression guards.
//
//   bun scripts/check-tokens.mjs                    verify against token-baseline.json
//   bun scripts/check-tokens.mjs --update-baseline  ratchet token-baseline.json to current counts
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTokenLinter } from '../../scripts/design-tokens/cli.mjs';

const PACKAGE_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SRC_DIR = fileURLToPath(new URL('../src/', import.meta.url));
const STYLES_DIR = join(SRC_DIR, 'styles');
const BASELINE_PATH = fileURLToPath(new URL('./token-baseline.json', import.meta.url));
const OWNER = 'tokens.css';

const { exitCode, report } = runTokenLinter({
    srcDir: SRC_DIR,
    packageRoot: PACKAGE_ROOT,
    baselinePath: BASELINE_PATH,
    packageName: 'frontend',
    updateCommand: 'bun scripts/check-tokens.mjs --update-baseline',
});

for (const line of report) {
    if (exitCode === 0) console.info(line);
    else console.error(line);
}

// ---------------------------------------------------------------------------
// Pure-token & route-scope regression guards
// ---------------------------------------------------------------------------
// 1. tokens.css must contain ONLY :root / :root[...] custom property declarations
//    (and @media (prefers-color-scheme: ...) wrapping :root[...]) — zero class
//    or element rules, so admin syncs stay lean.
const tokensFile = join(STYLES_DIR, OWNER);
const tokensNoComments = readFileSync(tokensFile, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const ALLOWED_ROOT_SEL = /^:root(?:\[[^\]]*\]|:not\(\[[^\]]*\]\))*$/;

function topLevelCssBlocks(css) {
    const blocks = [];
    let i = 0;
    while (i < css.length) {
        while (i < css.length && /\s/.test(css[i])) i += 1;
        if (i >= css.length) break;
        const open = css.indexOf('{', i);
        if (open === -1) break;
        const selector = css.slice(i, open).trim();
        let depth = 1;
        let j = open + 1;
        while (j < css.length && depth > 0) {
            if (css[j] === '{') depth += 1;
            else if (css[j] === '}') depth -= 1;
            j += 1;
        }
        blocks.push({ selector, body: css.slice(open + 1, j - 1) });
        i = j;
    }
    return blocks;
}

let guardFailures = 0;

const nonTokenSelectors = [];
for (const { selector, body } of topLevelCssBlocks(tokensNoComments)) {
    if (selector.startsWith('@media')) {
        for (const inner of topLevelCssBlocks(body)) {
            const parts = inner.selector.split(',').map((s) => s.trim()).filter(Boolean);
            for (const part of parts) {
                if (!ALLOWED_ROOT_SEL.test(part)) nonTokenSelectors.push(part);
            }
        }
    } else {
        const parts = selector.split(',').map((s) => s.trim()).filter(Boolean);
        for (const part of parts) {
            if (!ALLOWED_ROOT_SEL.test(part)) nonTokenSelectors.push(part);
        }
    }
}
if (nonTokenSelectors.length > 0) {
    console.error(`token-guard: ${OWNER} must contain only :root custom properties; found non-token rule(s): ${nonTokenSelectors.slice(0, 8).join(', ')}`);
    guardFailures += nonTokenSelectors.length;
}

// 2. Route-only stylesheets must never be re-imported into components/index.css.
const ROUTE_SCOPED_DENYLIST = [
    'design-system.css',
    'screener.css',
    'blog.css',
    'waitlist.css',
    'hero.css',
    'pages.css',
    'tools.css',
    'confirm.css',
];
const indexFile = join(STYLES_DIR, 'components', 'index.css');
const indexCss = readFileSync(indexFile, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
for (const sheet of ROUTE_SCOPED_DENYLIST) {
    if (new RegExp(`@import\\s+['"][^'"]*${sheet.replace('.', '\\.')}['"]`).test(indexCss)) {
        console.error(`token-guard: components/index.css must not globally import route-scoped stylesheet "${sheet}"`);
        guardFailures += 1;
    }
}

process.exit(exitCode !== 0 || guardFailures > 0 ? 1 : 0);
