#!/usr/bin/env bun

/**
 * Shared Bun verification runner.
 * Consumes scripts/verify-manifest.ts so local pre-push checks mirror CI gates
 * across backend, frontend, admin, and mail-worker.
 */

import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERIFY_PACKAGES, type PackageVerifySpec } from './verify-manifest.ts';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));

const RESET = '\x1b[0m';
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const BLUE = '\x1b[34m';
const CYAN = '\x1b[36m';

export interface CheckResult {
    name: string;
    success: boolean;
    duration: number;
    error?: string;
}

export interface VerifyOptions {
    rootDir?: string;
    packages?: readonly string[];
    includeAudit?: boolean;
    title?: string;
}

function log(message: string, color: string = RESET): void {
    console.info(`${color}${message}${RESET}`);
}

function logSection(title: string): void {
    console.info('\n' + '='.repeat(60));
    log(` ${title}`, CYAN);
    console.info('='.repeat(60) + '\n');
}

function runCommand(command: string, cwd: string, name: string): CheckResult {
    const startTime = Date.now();

    try {
        log(` Running: ${name}`, BLUE);
        execSync(command, {
            cwd,
            stdio: 'inherit',
            env: { ...process.env, FORCE_COLOR: '1' },
        });

        const duration = Date.now() - startTime;
        log(`[check] ${name} passed (${duration}ms)`, GREEN);
        return { name, success: true, duration };
    } catch (error) {
        const duration = Date.now() - startTime;
        log(`[x] ${name} failed (${duration}ms)`, RED);
        return {
            name,
            success: false,
            duration,
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

function verifyPackage(rootDir: string, spec: PackageVerifySpec): CheckResult[] {
    logSection(`${spec.label} Checks`);

    const pkgDir = path.join(rootDir, spec.dir);
    if (!existsSync(pkgDir)) {
        log(`[x] ${spec.label} directory not found at ${spec.dir}`, RED);
        return [
            {
                name: `${spec.label}: Directory check`,
                success: false,
                duration: 0,
                error: `Missing package directory: ${spec.dir}`,
            },
        ];
    }

    const results: CheckResult[] = [];

    if (spec.install) {
        const installResult = runCommand(
            'bun install --frozen-lockfile',
            pkgDir,
            `${spec.label}: Install frozen dependencies`,
        );
        results.push(installResult);

        if (!installResult.success) {
            log(`[warning] Skipping remaining ${spec.label} checks due to install failure`, YELLOW);
            return results;
        }
    }

    for (const step of spec.steps) {
        results.push(runCommand(step.command, pkgDir, `${spec.label}: ${step.label}`));
    }

    return results;
}

function runSecurityAudits(rootDir: string, specs: readonly PackageVerifySpec[]): CheckResult[] {
    const auditTargets = specs.filter((spec) => spec.audit);
    if (auditTargets.length === 0) return [];

    logSection('Security Audit');
    const results: CheckResult[] = [];

    for (const spec of auditTargets) {
        const pkgDir = path.join(rootDir, spec.dir);
        if (!existsSync(pkgDir)) continue;

        const startTime = Date.now();
        try {
            log(` Running: ${spec.label} security audit`, BLUE);
            execSync(`bun audit --cwd ${spec.dir} || true`, {
                cwd: rootDir,
                stdio: 'inherit',
            });
            const duration = Date.now() - startTime;
            log(`[info] ${spec.label} audit complete (${duration}ms)`, YELLOW);
            results.push({ name: `${spec.label}: Security audit`, success: true, duration });
        } catch {
            const duration = Date.now() - startTime;
            results.push({
                name: `${spec.label}: Security audit`,
                success: true,
                duration,
                error: 'Audit found vulnerabilities (informational)',
            });
        }
    }

    return results;
}

function printSummary(results: readonly CheckResult[]): void {
    logSection('Summary');

    const totalChecks = results.length;
    const passedChecks = results.filter((r) => r.success).length;
    const failedChecks = totalChecks - passedChecks;
    const totalDuration = results.reduce((sum, r) => sum + r.duration, 0);

    console.info(`Total checks: ${totalChecks}`);
    log(`Passed: ${passedChecks}`, GREEN);
    if (failedChecks > 0) {
        log(`Failed: ${failedChecks}`, RED);
    }
    console.info(`Total time: ${(totalDuration / 1000).toFixed(2)}s\n`);

    if (failedChecks > 0) {
        logSection('Failed Checks');
        for (const result of results.filter((r) => !r.success)) {
            log(`[x] ${result.name}`, RED);
            if (result.error) {
                console.info(` ${result.error}`);
            }
        }
        console.info('');
    }
}

export function runVerification(options: VerifyOptions = {}): boolean {
    const rootDir = options.rootDir ?? path.resolve(scriptDir, '..');
    const includeAudit = options.includeAudit ?? true;
    const title = options.title ?? 'Verification Runner';

    const selectedPackages = options.packages?.length
        ? VERIFY_PACKAGES.filter((pkg) => options.packages?.includes(pkg.name))
        : VERIFY_PACKAGES;

    log(`\n[verify] ${title}`, CYAN);
    log(`Packages: ${selectedPackages.map((pkg) => pkg.name).join(', ')}\n`, CYAN);

    const startTime = Date.now();
    const results: CheckResult[] = [];

    for (const spec of selectedPackages) {
        results.push(...verifyPackage(rootDir, spec));
    }

    if (selectedPackages.some((spec) => spec.name === 'backend') && existsSync(path.join(rootDir, 'scripts'))) {
        logSection('Root Scripts Checks');
        results.push(
            runCommand(
                './backend/node_modules/.bin/prettier --check --ignore-path .prettierignore "scripts/**/*.{ts,js,mjs}"',
                rootDir,
                'Scripts: Format check',
            ),
        );
    }

    if (includeAudit) {
        results.push(...runSecurityAudits(rootDir, selectedPackages));
    }

    const totalTime = Date.now() - startTime;
    printSummary(results);

    const allPassed = results.every((r) => r.success);
    if (allPassed) {
        log('[check] All checks passed! Safe to push.', GREEN);
    } else {
        log('[x] Some checks failed. Please fix errors before pushing.', RED);
    }
    log(`\nTotal validation time: ${(totalTime / 1000).toFixed(2)}s\n`, CYAN);

    return allPassed;
}

function parseCliArgs(argv: readonly string[]): VerifyOptions {
    const packages: string[] = [];
    let includeAudit = true;

    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === '--skip-audit') {
            includeAudit = false;
        } else if (arg === '--package' && argv[i + 1]) {
            packages.push(argv[i + 1]);
            i++;
        }
    }

    return {
        packages: packages.length > 0 ? packages : undefined,
        includeAudit,
    };
}

if (import.meta.main) {
    const ok = runVerification(parseCliArgs(process.argv.slice(2)));
    process.exit(ok ? 0 : 1);
}
