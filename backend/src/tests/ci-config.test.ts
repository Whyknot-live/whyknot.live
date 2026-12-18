/**
 * Config invariant guard for CI workflows, CircleCI, pre-push, and package manifests.
 *
 * Follows the pattern in backend/src/tests/env-example.test.ts: validates the real
 * repository files and proves via negative-control mutations that dropping dj/features,
 * any active package (backend, frontend, admin, mail-worker), dedicated test steps,
 * bun@1.4.4 pinning, or referencing nonexistent package scripts causes failure.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const REQUIRED_BRANCH = 'dj/features';
const PINNED_BUN = '1.4.4';
const ACTIVE_PACKAGES = ['backend', 'frontend', 'admin', 'mail-worker'] as const;
type ActivePackage = (typeof ACTIVE_PACKAGES)[number];

interface PackageManifest {
    packageManager?: string;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
}

interface ConfigBundle {
    githubCiYml: string;
    circleCiYml: string;
    prePushTs: string;
    verifyManifestTs: string;
    packages: Record<ActivePackage, PackageManifest>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseYaml(text: string): unknown {
    const bunYaml = (globalThis as { Bun?: { YAML?: { parse: (input: string) => unknown } } }).Bun?.YAML;
    if (!bunYaml) {
        throw new Error('Bun.YAML.parse is required to validate CI YAML configs');
    }
    return bunYaml.parse(text);
}

function extractBunRunScripts(command: string): string[] {
    const scripts: string[] = [];
    for (const match of command.matchAll(/\bbun\s+run\s+([a-zA-Z0-9:_-]+)/g)) {
        scripts.push(match[1]);
    }
    return scripts;
}

function validateGithubCi(ymlText: string, packages: Record<ActivePackage, PackageManifest>): string[] {
    const problems: string[] = [];
    let doc: unknown;
    try {
        doc = parseYaml(ymlText);
    } catch {
        return ['gha:invalid-yaml'];
    }
    if (!isRecord(doc)) return ['gha:invalid-yaml'];

    const onConfig = doc.on;
    if (!isRecord(onConfig)) {
        problems.push('gha:missing-on');
    } else {
        const pushConfig = isRecord(onConfig.push) ? onConfig.push : null;
        const pushBranches = Array.isArray(pushConfig?.branches) ? pushConfig.branches : [];
        if (!pushBranches.includes(REQUIRED_BRANCH)) {
            problems.push(`gha:push-missing-${REQUIRED_BRANCH}`);
        }

        if (!('pull_request' in onConfig)) {
            problems.push('gha:missing-pull_request');
        } else if (isRecord(onConfig.pull_request) && Array.isArray(onConfig.pull_request.branches)) {
            if (!onConfig.pull_request.branches.includes(REQUIRED_BRANCH)) {
                problems.push(`gha:pr-missing-${REQUIRED_BRANCH}`);
            }
        }
    }

    const jobs = isRecord(doc.jobs) ? doc.jobs : null;
    if (!jobs) {
        problems.push('gha:missing-jobs');
        return problems;
    }

    const verifyJob = isRecord(jobs.verify) ? jobs.verify : null;
    if (!verifyJob) {
        problems.push('gha:missing-verify-job');
    } else {
        const strategy = isRecord(verifyJob.strategy) ? verifyJob.strategy : null;
        const matrix = isRecord(strategy?.matrix) ? strategy.matrix : null;
        const matrixPkgs = Array.isArray(matrix?.package) ? matrix.package.map(String) : [];
        for (const pkg of ['frontend', 'backend', 'admin'] as const) {
            if (!matrixPkgs.includes(pkg)) {
                problems.push(`gha:matrix-missing-${pkg}`);
            }
        }

        const steps = Array.isArray(verifyJob.steps) ? verifyJob.steps : [];
        let sawBunPin = false;
        let sawTestsStep = false;

        for (const step of steps) {
            if (!isRecord(step)) continue;
            if (typeof step.uses === 'string' && step.uses.startsWith('oven-sh/setup-bun')) {
                const withCfg = isRecord(step.with) ? step.with : null;
                const version = withCfg ? String(withCfg['bun-version'] ?? '') : '';
                if (version !== PINNED_BUN) {
                    problems.push(`gha:verify-wrong-bun-version:${version}`);
                } else {
                    sawBunPin = true;
                }
            }
            if (typeof step.run === 'string') {
                const scripts = extractBunRunScripts(step.run);
                if (scripts.includes('test')) {
                    sawTestsStep = true;
                    if (typeof step.if === 'string' && step.if.includes('admin')) {
                        problems.push('gha:admin-tests-excluded');
                    }
                }
                for (const pkg of matrixPkgs) {
                    if (pkg === 'backend' || pkg === 'frontend' || pkg === 'admin') {
                        const pkgScripts = packages[pkg]?.scripts ?? {};
                        for (const script of scripts) {
                            if (!(script in pkgScripts)) {
                                problems.push(`gha:missing-script:${pkg}:${script}`);
                            }
                        }
                    }
                }
            }
        }

        if (!sawBunPin) problems.push('gha:verify-missing-bun-pin');
        if (!sawTestsStep) problems.push('gha:verify-missing-test-step');
    }

    const mailJob = Object.values(jobs).find(
        (job) =>
            isRecord(job) &&
            Array.isArray(job.steps) &&
            job.steps.some((step) => isRecord(step) && step['working-directory'] === 'mail-worker'),
    );
    if (!isRecord(mailJob)) {
        problems.push('gha:missing-mail-worker-job');
    } else {
        const steps = Array.isArray(mailJob.steps) ? mailJob.steps : [];
        let sawBunPin = false;
        let sawLint = false;
        let sawTest = false;

        for (const step of steps) {
            if (!isRecord(step)) continue;
            if (typeof step.uses === 'string' && step.uses.startsWith('oven-sh/setup-bun')) {
                const withCfg = isRecord(step.with) ? step.with : null;
                const version = withCfg ? String(withCfg['bun-version'] ?? '') : '';
                if (version !== PINNED_BUN) {
                    problems.push(`gha:mail-worker-wrong-bun-version:${version}`);
                } else {
                    sawBunPin = true;
                }
            }
            if (typeof step.run === 'string' && step['working-directory'] === 'mail-worker') {
                const scripts = extractBunRunScripts(step.run);
                if (scripts.includes('lint')) sawLint = true;
                if (scripts.includes('test')) sawTest = true;
                const pkgScripts = packages['mail-worker']?.scripts ?? {};
                for (const script of scripts) {
                    if (!(script in pkgScripts)) {
                        problems.push(`gha:missing-script:mail-worker:${script}`);
                    }
                }
            }
        }

        if (!sawBunPin) problems.push('gha:mail-worker-missing-bun-pin');
        if (!sawLint) problems.push('gha:mail-worker-missing-lint');
        if (!sawTest) problems.push('gha:mail-worker-missing-test');
    }

    return problems;
}

function getWorkflowJobEntry(workflowJobs: unknown[], jobName: string): Record<string, unknown> | null {
    for (const entry of workflowJobs) {
        if (entry === jobName) return {};
        if (isRecord(entry) && jobName in entry) {
            const config = entry[jobName];
            return isRecord(config) ? config : {};
        }
    }
    return null;
}

function validateCircleCi(ymlText: string, packages: Record<ActivePackage, PackageManifest>): string[] {
    const problems: string[] = [];
    if (/ignore:\s*\/\.\*\/\./.test(ymlText)) {
        problems.push('circleci:trailing-period-regex-typo');
    }

    let doc: unknown;
    try {
        doc = parseYaml(ymlText);
    } catch {
        return [...problems, 'circleci:invalid-yaml'];
    }
    if (!isRecord(doc)) return [...problems, 'circleci:invalid-yaml'];

    const executors = isRecord(doc.executors) ? doc.executors : null;
    const bunExec = isRecord(executors?.['bun-executor']) ? executors['bun-executor'] : null;
    const dockerList = Array.isArray(bunExec?.docker) ? bunExec.docker : [];
    const firstImage = isRecord(dockerList[0]) ? String(dockerList[0].image ?? '') : '';
    if (firstImage !== `oven/bun:${PINNED_BUN}`) {
        problems.push(`circleci:wrong-bun-image:${firstImage}`);
    }

    const jobs = isRecord(doc.jobs) ? doc.jobs : null;
    if (!jobs) {
        problems.push('circleci:missing-jobs');
        return problems;
    }

    const requiredJobs = [
        'backend-install',
        'backend-lint',
        'backend-typecheck',
        'backend-test',
        'backend-build',
        'frontend-install',
        'frontend-lint',
        'frontend-typecheck',
        'frontend-test',
        'frontend-build',
        'admin-install',
        'admin-lint',
        'admin-typecheck',
        'admin-test',
        'admin-build',
        'mail-worker-verify',
        'security-scan',
    ] as const;

    for (const jobName of requiredJobs) {
        if (!isRecord(jobs[jobName])) {
            problems.push(`circleci:missing-job:${jobName}`);
        }
    }

    // Verify every `cd <pkg> && bun run <script>` exists in package.json
    for (const [jobName, jobDef] of Object.entries(jobs)) {
        if (!isRecord(jobDef) || !Array.isArray(jobDef.steps)) continue;
        for (const step of jobDef.steps) {
            if (!isRecord(step) || !isRecord(step.run) || typeof step.run.command !== 'string') continue;
            const cmd = step.run.command;
            const cdMatch = cmd.match(/\bcd\s+(backend|frontend|admin|mail-worker)\b/);
            if (!cdMatch) continue;
            const pkg = cdMatch[1] as ActivePackage;
            const pkgScripts = packages[pkg]?.scripts ?? {};
            for (const script of extractBunRunScripts(cmd)) {
                if (!(script in pkgScripts)) {
                    problems.push(`circleci:missing-script:${jobName}:${pkg}:${script}`);
                }
            }
        }
    }

    // Verify security-scan audits backend, frontend, and admin
    const securityJob = isRecord(jobs['security-scan']) ? jobs['security-scan'] : null;
    const securityText = JSON.stringify(securityJob ?? {});
    for (const pkg of ['backend', 'frontend', 'admin'] as const) {
        if (!securityText.includes(`bun audit --cwd ${pkg}`)) {
            problems.push(`circleci:security-scan-missing-${pkg}`);
        }
    }

    // Verify development workflow triggers on dj/features and wires all packages + test jobs
    const workflows = isRecord(doc.workflows) ? doc.workflows : null;
    const devWorkflow = isRecord(workflows?.development) ? workflows.development : null;
    const devJobs = Array.isArray(devWorkflow?.jobs) ? devWorkflow.jobs : null;
    if (!devJobs) {
        problems.push('circleci:missing-development-workflow');
        return problems;
    }

    for (const rootJob of ['backend-install', 'frontend-install', 'admin-install', 'mail-worker-verify'] as const) {
        const entry = getWorkflowJobEntry(devJobs, rootJob);
        if (!entry) {
            problems.push(`circleci:dev-missing-${rootJob}`);
            continue;
        }
        const filters = isRecord(entry.filters) ? entry.filters : null;
        const branches = isRecord(filters?.branches) ? filters.branches : null;
        const only = branches?.only;
        const hasBranch = Array.isArray(only) ? only.includes(REQUIRED_BRANCH) : only === REQUIRED_BRANCH;
        if (!hasBranch) {
            problems.push(`circleci:dev-${rootJob}-missing-${REQUIRED_BRANCH}`);
        }
    }

    for (const devJob of [
        'backend-test',
        'frontend-test',
        'admin-lint',
        'admin-typecheck',
        'admin-test',
        'admin-build',
    ] as const) {
        if (!getWorkflowJobEntry(devJobs, devJob)) {
            problems.push(`circleci:dev-missing-${devJob}`);
        }
    }

    const frontendBuildEntry = getWorkflowJobEntry(devJobs, 'frontend-build');
    const frontendBuildReqs = Array.isArray(frontendBuildEntry?.requires) ? frontendBuildEntry.requires : [];
    if (!frontendBuildReqs.includes('frontend-test')) {
        problems.push('circleci:dev-frontend-build-missing-frontend-test');
    }

    const adminBuildEntry = getWorkflowJobEntry(devJobs, 'admin-build');
    const adminBuildReqs = Array.isArray(adminBuildEntry?.requires) ? adminBuildEntry.requires : [];
    if (!adminBuildReqs.includes('admin-test')) {
        problems.push('circleci:dev-admin-build-missing-admin-test');
    }

    return problems;
}

function validatePrePushAndManifest(
    prePushTs: string,
    verifyManifestTs: string,
    packages: Record<ActivePackage, PackageManifest>,
): string[] {
    const problems: string[] = [];

    const firstLine = prePushTs.split('\n')[0]?.trim() ?? '';
    if (firstLine !== '#!/usr/bin/env bun') {
        problems.push(`prepush:wrong-shebang:${firstLine}`);
    }
    if (prePushTs.includes('bun run check')) {
        problems.push('prepush:stale-frontend-check');
    }
    if (!prePushTs.includes('./verify-all.ts') && !prePushTs.includes('./verify-manifest.ts')) {
        problems.push('prepush:not-delegating-to-shared-runner');
    }

    if (!verifyManifestTs.includes(`PINNED_BUN_VERSION = '${PINNED_BUN}'`)) {
        problems.push('manifest:wrong-bun-pin');
    }
    if (!verifyManifestTs.includes(`DEVELOPMENT_BRANCH = '${REQUIRED_BRANCH}'`)) {
        problems.push('manifest:wrong-development-branch');
    }

    for (const pkg of ACTIVE_PACKAGES) {
        const pkgBlockRegex = new RegExp(`name:\\s*'${pkg}'[\\s\\S]*?steps:\\s*\\[([\\s\\S]*?)\\]`);
        const match = verifyManifestTs.match(pkgBlockRegex);
        if (!match) {
            problems.push(`manifest:missing-package:${pkg}`);
            continue;
        }
        const stepsBody = match[1];
        const scripts = extractBunRunScripts(stepsBody);
        if (!scripts.includes('test')) {
            problems.push(`manifest:missing-test:${pkg}`);
        }
        if (!scripts.includes('lint')) {
            problems.push(`manifest:missing-lint:${pkg}`);
        }
        const pkgScripts = packages[pkg]?.scripts ?? {};
        for (const script of scripts) {
            if (!(script in pkgScripts)) {
                problems.push(`manifest:missing-script:${pkg}:${script}`);
            }
        }
    }

    return problems;
}

function validatePackageManifests(packages: Record<ActivePackage, PackageManifest>): string[] {
    const problems: string[] = [];
    for (const pkg of ACTIVE_PACKAGES) {
        const manifest = packages[pkg];
        if (manifest.packageManager !== `bun@${PINNED_BUN}`) {
            problems.push(`pkg:wrong-packageManager:${pkg}:${manifest.packageManager ?? 'missing'}`);
        }
    }
    if (!packages.frontend.scripts?.lint?.includes('bun test')) {
        problems.push('pkg:frontend-lint-missing-bun-test-guard');
    }
    if (packages['mail-worker'].dependencies && Object.keys(packages['mail-worker'].dependencies).length > 0) {
        problems.push('pkg:mail-worker-has-runtime-dependencies');
    }
    return problems;
}

function validateAll(bundle: ConfigBundle): string[] {
    return [
        ...validateGithubCi(bundle.githubCiYml, bundle.packages),
        ...validateCircleCi(bundle.circleCiYml, bundle.packages),
        ...validatePrePushAndManifest(bundle.prePushTs, bundle.verifyManifestTs, bundle.packages),
        ...validatePackageManifests(bundle.packages),
    ];
}

function loadRealBundle(): ConfigBundle {
    const read = (relPath: string): string => readFileSync(new URL(relPath, import.meta.url), 'utf8');
    const readJson = (relPath: string): PackageManifest => JSON.parse(read(relPath)) as PackageManifest;

    return {
        githubCiYml: read('../../../.github/workflows/ci.yml'),
        circleCiYml: read('../../../.circleci/config.yml'),
        prePushTs: read('../../../scripts/pre-push.ts'),
        verifyManifestTs: read('../../../scripts/verify-manifest.ts'),
        packages: {
            backend: readJson('../../../backend/package.json'),
            frontend: readJson('../../../frontend/package.json'),
            admin: readJson('../../../admin/package.json'),
            'mail-worker': readJson('../../../mail-worker/package.json'),
        },
    };
}

const realBundle = loadRealBundle();

describe('CI, CircleCI, pre-push, and package manifest invariants', () => {
    it('passes all invariants on the real repository configs', () => {
        assert.deepEqual(validateAll(realBundle), []);
    });

    it('negative control: dropping dj/features from GitHub Actions fails', () => {
        const mutated = realBundle.githubCiYml.replaceAll('dj/features', 'develop');
        const problems = validateGithubCi(mutated, realBundle.packages);
        assert.ok(problems.includes('gha:push-missing-dj/features'));
        assert.ok(problems.includes('gha:pr-missing-dj/features'));
    });

    it('negative control: re-introducing admin test exclusion in GitHub Actions fails', () => {
        const mutated = realBundle.githubCiYml.replace(
            '      - name: Tests\n        run: bun run test',
            "      - name: Tests\n        if: matrix.package != 'admin'\n        run: bun run test",
        );
        const problems = validateGithubCi(mutated, realBundle.packages);
        assert.ok(problems.includes('gha:admin-tests-excluded'));
    });

    it('negative control: removing mail-worker from GitHub Actions fails', () => {
        const mutated = realBundle.githubCiYml.split('  verify-mail-worker:')[0];
        const problems = validateGithubCi(mutated, realBundle.packages);
        assert.ok(problems.includes('gha:missing-mail-worker-job'));
    });

    it('negative control: wrong Bun version in GitHub Actions fails', () => {
        const mutated = realBundle.githubCiYml.replace("bun-version: '1.4.4'", "bun-version: '1.2.14'");
        const problems = validateGithubCi(mutated, realBundle.packages);
        assert.ok(problems.includes('gha:verify-wrong-bun-version:1.2.14'));
    });

    it('negative control: dropping dj/features from CircleCI fails', () => {
        const mutated = realBundle.circleCiYml.replaceAll('                - dj/features\n', '');
        const problems = validateCircleCi(mutated, realBundle.packages);
        assert.ok(problems.includes('circleci:dev-backend-install-missing-dj/features'));
        assert.ok(problems.includes('circleci:dev-frontend-install-missing-dj/features'));
        assert.ok(problems.includes('circleci:dev-admin-install-missing-dj/features'));
        assert.ok(problems.includes('circleci:dev-mail-worker-verify-missing-dj/features'));
    });

    it('negative control: dropping frontend-test from CircleCI fails', () => {
        const mutated = realBundle.circleCiYml.replaceAll('frontend-test', 'frontend-unused');
        const problems = validateCircleCi(mutated, realBundle.packages);
        assert.ok(problems.includes('circleci:missing-job:frontend-test'));
        assert.ok(problems.includes('circleci:dev-missing-frontend-test'));
        assert.ok(problems.includes('circleci:dev-frontend-build-missing-frontend-test'));
    });

    it('negative control: dropping admin-test from CircleCI fails', () => {
        const mutated = realBundle.circleCiYml.replaceAll('admin-test', 'admin-unused');
        const problems = validateCircleCi(mutated, realBundle.packages);
        assert.ok(problems.includes('circleci:missing-job:admin-test'));
        assert.ok(problems.includes('circleci:dev-missing-admin-test'));
        assert.ok(problems.includes('circleci:dev-admin-build-missing-admin-test'));
    });

    it('negative control: dropping mail-worker-verify from CircleCI fails', () => {
        const mutated = realBundle.circleCiYml.replaceAll('mail-worker-verify', 'other-job');
        const problems = validateCircleCi(mutated, realBundle.packages);
        assert.ok(problems.includes('circleci:missing-job:mail-worker-verify'));
        assert.ok(problems.includes('circleci:dev-missing-mail-worker-verify'));
    });

    it('negative control: wrong Bun image or trailing-period typo in CircleCI fails', () => {
        const wrongBun = realBundle.circleCiYml.replace('oven/bun:1.4.4', 'oven/bun:1.2.14');
        assert.ok(validateCircleCi(wrongBun, realBundle.packages).includes('circleci:wrong-bun-image:oven/bun:1.2.14'));

        const trailingPeriod = realBundle.circleCiYml.replace(/ignore: \/\.\*\/\s*$/, 'ignore: /.*/.');
        assert.ok(
            validateCircleCi(trailingPeriod, realBundle.packages).includes('circleci:trailing-period-regex-typo'),
        );
    });

    it('negative control: reverting pre-push shebang to tsx or invoking nonexistent frontend check fails', () => {
        const tsxShebang = realBundle.prePushTs.replace('#!/usr/bin/env bun', '#!/usr/bin/env tsx');
        assert.ok(
            validatePrePushAndManifest(tsxShebang, realBundle.verifyManifestTs, realBundle.packages).includes(
                'prepush:wrong-shebang:#!/usr/bin/env tsx',
            ),
        );

        const badScriptManifest = realBundle.verifyManifestTs.replace(
            "{ id: 'typecheck', label: 'TypeScript check', script: 'typecheck', command: 'bun run typecheck' },",
            "{ id: 'typecheck', label: 'Astro check', script: 'check', command: 'bun run check' },",
        );
        const problems = validatePrePushAndManifest(realBundle.prePushTs, badScriptManifest, realBundle.packages);
        assert.ok(problems.some((p) => p.startsWith('manifest:missing-script:')));
    });

    it('negative control: wrong packageManager bun version fails', () => {
        const mutatedPackages: Record<ActivePackage, PackageManifest> = {
            ...realBundle.packages,
            'mail-worker': {
                ...realBundle.packages['mail-worker'],
                packageManager: 'bun@1.2.14',
            },
        };
        const problems = validatePackageManifests(mutatedPackages);
        assert.ok(problems.includes('pkg:wrong-packageManager:mail-worker:bun@1.2.14'));
    });
});
