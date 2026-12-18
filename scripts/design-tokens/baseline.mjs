// Ratcheting per-file, per-rule baseline evaluation and formatting for the design-token linter.
import { RULES } from './rules.mjs';

export const BASELINE_VERSION = 1;

/**
 * Produces a deterministically sorted baseline payload from per-file, per-rule counts.
 * Strictly unbaselined rules (e.g. guarded-root-tokens) are never stored in the baseline.
 */
export function buildBaseline(countsByFile) {
    const files = {};
    for (const file of Object.keys(countsByFile).sort()) {
        const ruleCounts = {};
        for (const rule of Object.keys(countsByFile[file]).sort()) {
            const meta = RULES[rule];
            if (meta?.strictlyUnbaselined) continue;
            const count = countsByFile[file][rule];
            if (count > 0) ruleCounts[rule] = count;
        }
        if (Object.keys(ruleCounts).length > 0) {
            files[file] = ruleCounts;
        }
    }
    return {
        version: BASELINE_VERSION,
        files,
    };
}

/**
 * Evaluates current scan results against a committed baseline.
 *
 * - Strictly unbaselined rules always fail on any hit.
 * - Any (file, rule) where actual > baseline (default 0) fails as an exceeded ceiling.
 * - Any (file, rule) where actual < baseline fails as a stale ceiling so the ratchet locks in progress.
 */
export function evaluateBaseline({ violations, countsByFile, baseline }) {
    const baselineFiles = baseline?.files ?? {};
    const unbaselinedFailures = [];
    const exceeded = [];
    const stale = [];

    const samplesByKey = new Map();
    for (const v of violations) {
        if (RULES[v.rule]?.strictlyUnbaselined) {
            unbaselinedFailures.push(v);
            continue;
        }
        const key = `${v.file}::${v.rule}`;
        if (!samplesByKey.has(key)) samplesByKey.set(key, []);
        const list = samplesByKey.get(key);
        if (list.length < 3) list.push(v);
    }

    const allFiles = new Set([
        ...Object.keys(countsByFile),
        ...Object.keys(baselineFiles),
    ]);

    for (const file of [...allFiles].sort()) {
        const actualRules = countsByFile[file] ?? {};
        const allowedRules = baselineFiles[file] ?? {};
        const allRules = new Set([
            ...Object.keys(actualRules),
            ...Object.keys(allowedRules),
        ]);

        for (const rule of [...allRules].sort()) {
            if (RULES[rule]?.strictlyUnbaselined) continue;
            const actual = actualRules[rule] ?? 0;
            const allowed = allowedRules[rule] ?? 0;

            if (actual > allowed) {
                exceeded.push({
                    file,
                    rule,
                    actual,
                    allowed,
                    delta: actual - allowed,
                    samples: samplesByKey.get(`${file}::${rule}`) ?? [],
                });
            } else if (actual < allowed) {
                stale.push({
                    file,
                    rule,
                    actual,
                    allowed,
                    delta: allowed - actual,
                });
            }
        }
    }

    let totalViolations = 0;
    for (const ruleMap of Object.values(countsByFile)) {
        for (const count of Object.values(ruleMap)) totalViolations += count;
    }

    let totalBaselined = 0;
    for (const ruleMap of Object.values(baselineFiles)) {
        for (const count of Object.values(ruleMap)) totalBaselined += count;
    }

    return {
        ok: unbaselinedFailures.length === 0 && exceeded.length === 0 && stale.length === 0,
        unbaselinedFailures,
        exceeded,
        stale,
        totalViolations,
        totalBaselined,
    };
}

/**
 * Formats an actionable report for CLI output.
 */
export function formatReport(evaluation, { packageName, updateCommand }) {
    const lines = [];

    if (evaluation.unbaselinedFailures.length > 0) {
        lines.push(`token-guard (${packageName}): strictly forbidden brand-token redefinition(s):`);
        for (const hit of evaluation.unbaselinedFailures) {
            lines.push(`  ${hit.file}:${hit.line} [${hit.rule}] redefines ${hit.value}`);
        }
        lines.push(`  Guidance: ${RULES['guarded-root-tokens'].guidance}`);
    }

    if (evaluation.exceeded.length > 0) {
        lines.push(`token-guard (${packageName}): ${evaluation.exceeded.length} baseline ceiling(s) exceeded:`);
        for (const item of evaluation.exceeded) {
            const meta = RULES[item.rule];
            lines.push(
                `  ${item.file} [${item.rule}]: found ${item.actual}, baseline allows ${item.allowed} (+${item.delta})`,
            );
            for (const s of item.samples) {
                lines.push(`    line ${s.line}: ${s.value}`);
            }
            if (meta?.guidance) {
                lines.push(`    fix: ${meta.guidance}`);
            }
        }
    }

    if (evaluation.stale.length > 0) {
        lines.push(
            `token-guard (${packageName}): ${evaluation.stale.length} baseline ceiling(s) can be ratcheted down:`,
        );
        for (const item of evaluation.stale) {
            lines.push(
                `  ${item.file} [${item.rule}]: found ${item.actual}, baseline still allows ${item.allowed} (-${item.delta})`,
            );
        }
        lines.push(`  Run \`${updateCommand}\` to lock in the lower baseline.`);
    }

    if (evaluation.ok) {
        lines.push(
            `token-guard (${packageName}): OK — ${evaluation.totalViolations} baselined violation(s), 0 regressions.`,
        );
    }

    return lines;
}
