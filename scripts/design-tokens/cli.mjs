// Shared CLI entry point for frontend/scripts/check-tokens.mjs and admin/scripts/check-tokens.mjs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { buildBaseline, evaluateBaseline, formatReport } from './baseline.mjs';
import { DEFAULT_OWNER, scanDirectory } from './rules.mjs';

function loadBaseline(baselinePath) {
    if (!existsSync(baselinePath)) {
        return { version: 1, files: {} };
    }
    const raw = readFileSync(baselinePath, 'utf8');
    return JSON.parse(raw);
}

/**
 * Executes the token linter for a package directory.
 * Returns { exitCode, evaluation, report } without calling process.exit so callers/tests can inspect it.
 */
export function runTokenLinter({
    srcDir,
    packageRoot,
    baselinePath,
    packageName,
    updateCommand = 'bun scripts/check-tokens.mjs --update-baseline',
    ownerFile = DEFAULT_OWNER,
    argv = process.argv.slice(2),
}) {
    const args = new Set(argv);
    const updateBaseline = args.has('--update-baseline');

    const { violations, countsByFile } = scanDirectory({
        srcDir,
        packageRoot,
        ownerFile,
    });

    if (updateBaseline) {
        const nextBaseline = buildBaseline(countsByFile);
        const evaluation = evaluateBaseline({
            violations,
            countsByFile,
            baseline: nextBaseline,
        });
        if (evaluation.unbaselinedFailures.length > 0) {
            const report = formatReport(evaluation, { packageName, updateCommand });
            return { exitCode: 1, evaluation, report };
        }
        writeFileSync(baselinePath, `${JSON.stringify(nextBaseline, null, 2)}\n`, 'utf8');
        const fileCount = Object.keys(nextBaseline.files).length;
        const report = [
            `token-guard (${packageName}): updated baseline with ${evaluation.totalViolations} violation(s) across ${fileCount} file(s).`,
        ];
        return { exitCode: 0, evaluation, report };
    }

    const baseline = loadBaseline(baselinePath);
    const evaluation = evaluateBaseline({
        violations,
        countsByFile,
        baseline,
    });
    const report = formatReport(evaluation, { packageName, updateCommand });
    return {
        exitCode: evaluation.ok ? 0 : 1,
        evaluation,
        report,
    };
}
