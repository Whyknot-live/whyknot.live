// Keeps admin/src/styles/tokens.css in step with the single token source,
// frontend/src/styles/tokens.css (see AGENTS.md and DESIGN.md).
//
//   bun scripts/sync-tokens.mjs           check (default): fail on drift
//   bun scripts/sync-tokens.mjs --check   same as above
//   bun scripts/sync-tokens.mjs --strict  retained alias for the default strict check
//   bun scripts/sync-tokens.mjs --write   overwrite the admin copy from the frontend source
//
// Before running --write: on 2026-09-29 the admin copy differed from the frontend file (for example
// --font-sans, --radius-md/lg, the gradient-title tokens, --color-link-hover). Those may be
// intentional. --write replaces the whole file, so review the check output first.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { HEADER, checkTokens } from './sync-tokens-lib';

const SOURCE = fileURLToPath(new URL('../../frontend/src/styles/tokens.css', import.meta.url));
const TARGET = fileURLToPath(new URL('../src/styles/tokens.css', import.meta.url));

const args = new Set(process.argv.slice(2));
const write = args.has('--write');

if (!existsSync(SOURCE)) {
    console.error('tokens-sync: frontend/src/styles/tokens.css is required for verification.');
    process.exit(1);
}

const source = readFileSync(SOURCE, 'utf8').replace(/\r\n/g, '\n');

if (write) {
    writeFileSync(TARGET, HEADER + source);
    console.info('tokens-sync: wrote admin/src/styles/tokens.css from the frontend source.');
    process.exit(0);
}

const actual = existsSync(TARGET) ? readFileSync(TARGET, 'utf8').replace(/\r\n/g, '\n') : '';
const result = checkTokens(source, actual, HEADER);
if (result.exitCode === 0) {
    console.info('tokens-sync: OK, admin tokens match the frontend source.');
    process.exit(0);
}

for (const line of result.report) {
    console.warn(line);
}
process.exit(result.exitCode);
