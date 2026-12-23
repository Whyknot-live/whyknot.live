// Guards the single-source token architecture and DESIGN.md rules for admin/.
// Delegates scanning and ratcheting baseline checks to scripts/design-tokens/.
//
//   bun scripts/check-tokens.mjs                    verify against token-baseline.json
//   bun scripts/check-tokens.mjs --update-baseline  ratchet token-baseline.json to current counts
import { fileURLToPath } from 'node:url';

const cliUrl = new URL('../../scripts/design-tokens/cli.mjs', import.meta.url).href;
const { runTokenLinter } = await import(cliUrl);

const PACKAGE_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SRC_DIR = fileURLToPath(new URL('../src/', import.meta.url));
const BASELINE_PATH = fileURLToPath(new URL('./token-baseline.json', import.meta.url));

const { exitCode, report } = runTokenLinter({
    srcDir: SRC_DIR,
    packageRoot: PACKAGE_ROOT,
    baselinePath: BASELINE_PATH,
    packageName: 'admin',
    updateCommand: 'bun scripts/check-tokens.mjs --update-baseline',
});

for (const line of report) {
    if (exitCode === 0) console.info(line);
    else console.error(line);
}

process.exit(exitCode);
