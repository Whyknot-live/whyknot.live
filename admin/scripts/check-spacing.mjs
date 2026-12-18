// Guards the 4px/8pt spacing rhythm across admin stylesheets and Astro <style> blocks.
// Fails if any raw px/rem literal outside tokens.css falls off the 4px grid.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractAstroStyleChunks, findOffGridSpacing } from './check-spacing-lib';

const SRC_DIR = fileURLToPath(new URL('../src/', import.meta.url));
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
    console.info('spacing-guard: OK — all admin spacing declarations sit on the 4px grid or use --space-* tokens');
    process.exit(0);
}

console.error(`spacing-guard: ${spacingHits.length} off-grid spacing declaration(s) found. Use --space-* tokens from ${OWNER}:`);
for (const hit of spacingHits) {
    console.error(`  ${relative(process.cwd(), hit.file)}:${hit.line}  ${hit.property}: ${hit.value} (off-grid: ${hit.offending.join(', ')})`);
}
process.exit(1);
