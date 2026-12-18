// Guards the single-source token architecture and DESIGN.md rules for frontend/.
// Delegates scanning and ratcheting baseline checks to scripts/design-tokens/,
// and enforces strict Section 6 radius, non-CTA pill, and hairline border guards.
//
//   bun scripts/check-tokens.mjs                    verify against token-baseline.json + strict style guards
//   bun scripts/check-tokens.mjs --update-baseline  ratchet token-baseline.json to current counts
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTokenLinter } from '../../scripts/design-tokens/cli.mjs';
import { auditCssText } from './style-guards';

const OWNER = 'tokens.css';
const PACKAGE_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SRC_DIR = fileURLToPath(new URL('../src/', import.meta.url));
const BASELINE_PATH = fileURLToPath(new URL('./token-baseline.json', import.meta.url));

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

// Returns [{ file, text }] chunks of CSS: whole .css files, and <style> bodies from .astro files.
function cssChunks(dir) {
    const chunks = [];
    for (const file of collectAll(dir, ['.css', '.astro'])) {
        const raw = readFileSync(file, 'utf8');
        if (file.endsWith('.css')) {
            chunks.push({ file, text: raw });
        } else {
            const re = /<style[^>]*>([\s\S]*?)<\/style>/g;
            let m;
            while ((m = re.exec(raw)) !== null) chunks.push({ file, text: m[1] });
        }
    }
    return chunks;
}

function reportSummary(title, hits) {
    if (hits.length === 0) {
        console.info(`token-check: ${title}: none`);
        return;
    }
    const byFile = new Map();
    for (const h of hits) byFile.set(h.file, (byFile.get(h.file) ?? 0) + 1);
    console.error(`token-check: ${title}: ${hits.length} in ${byFile.size} file(s)`);
    for (const h of hits.slice(0, 12)) {
        console.error(`  ${relative(process.cwd(), h.file)}  [${h.selector}]  ${h.declaration}`);
    }
    if (hits.length > 12) console.error(`  ... and ${hits.length - 12} more`);
}

const rawRadiusHits = [];
const nonCtaPillHits = [];
const thickBorderHits = [];
for (const { file, text } of cssChunks(SRC_DIR)) {
    const base = file.split('/').pop();
    if (base === OWNER) continue;
    for (const v of auditCssText(file, text)) {
        if (v.rule === 'raw-radius') rawRadiusHits.push(v);
        else if (v.rule === 'non-cta-pill') nonCtaPillHits.push(v);
        else if (v.rule === 'thick-border') thickBorderHits.push(v);
    }
}

reportSummary('raw border-radius literals outside tokens.css', rawRadiusHits);
reportSummary('non-allowlisted --radius-full / pill usage outside tokens.css', nonCtaPillHits);
reportSummary('non-focus borders thicker than 1px outside tokens.css', thickBorderHits);

const styleGuardFailures = rawRadiusHits.length + nonCtaPillHits.length + thickBorderHits.length;
if (styleGuardFailures > 0) {
    console.error(`\ntoken-guard: ${styleGuardFailures} style-guard violation(s).`);
}

process.exit(exitCode !== 0 || styleGuardFailures > 0 ? 1 : 0);
