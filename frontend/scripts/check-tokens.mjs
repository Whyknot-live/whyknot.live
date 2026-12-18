// Guards the single-source token architecture and DESIGN.md rules for frontend/.
// Delegates scanning and ratcheting baseline checks to scripts/design-tokens/,
// and additionally enforces a strict 4px spacing grid guard via check-spacing-lib.
//
//   bun scripts/check-tokens.mjs                    verify against token-baseline.json + strict spacing guard
//   bun scripts/check-tokens.mjs --update-baseline  ratchet token-baseline.json to current counts
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTokenLinter } from '../../scripts/design-tokens/cli.mjs';
import { extractAstroStyleChunks, findOffGridSpacing } from './check-spacing-lib';

const PACKAGE_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SRC_DIR = fileURLToPath(new URL('../src/', import.meta.url));
const BASELINE_PATH = fileURLToPath(new URL('./token-baseline.json', import.meta.url));
const OWNER = 'tokens.css';

function collectAll(dir, exts) {
    const out = [];
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) out.push(...collectAll(full, exts));
        else if (exts.some((e) => name.endsWith(e))) out.push(full);
    }
    return out;
}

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

const spacingHits = [];
for (const file of collectAll(SRC_DIR, ['.css', '.astro'])) {
    const raw = readFileSync(file, 'utf8');
    if (file.endsWith('.css')) {
        spacingHits.push(...findOffGridSpacing(file, raw, { baseLine: 1, ownerFile: OWNER }));
    } else {
        for (const chunk of extractAstroStyleChunks(raw)) {
            spacingHits.push(...findOffGridSpacing(file, chunk.text, { baseLine: chunk.baseLine, ownerFile: OWNER }));
        }
    }
}

if (spacingHits.length === 0) {
    console.info('token-check: off-4px spacing literals outside tokens.css: none');
} else {
    console.error(`token-check: off-4px spacing literals outside tokens.css: ${spacingHits.length}`);
    for (const hit of spacingHits) {
        console.error(
            `  ${relative(process.cwd(), hit.file)}:${hit.line}  ${hit.property}: ${hit.value} (off-grid: ${hit.offending.join(', ')}) — use --space-* tokens`,
        );
    }
}

process.exit(exitCode !== 0 || spacingHits.length > 0 ? 1 : 0);
