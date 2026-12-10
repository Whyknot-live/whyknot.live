#!/usr/bin/env bun

/**
 * Pre-push validation script
 * Runs all checks that would run on CircleCI/GitHub Actions
 * to ensure no failures in CI/CD pipeline
 */

import { execSync } from 'child_process';
import { existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const RESET = '\x1b[0m';
const RED = '\x1b[31m';
const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const BLUE = '\x1b[34m';
const CYAN = '\x1b[36m';

type PackageName = 'backend' | 'frontend' | 'admin';

const ALL_PACKAGES: PackageName[] = ['backend', 'frontend', 'admin'];

interface CheckResult {
  name: string;
  success: boolean;
  duration: number;
  error?: string;
}

class PrePushValidator {
  private results: CheckResult[] = [];
  private rootDir: string;
  private changedOnly: boolean;

  constructor(changedOnly: boolean = false) {
    this.rootDir = path.resolve(__dirname, '..');
    this.changedOnly = changedOnly;
  }

  private log(message: string, color: string = RESET) {
    console.log(`${color}${message}${RESET}`);
  }

  private logSection(title: string) {
    console.log('\n' + '='.repeat(60));
    this.log(` ${title}`, CYAN);
    console.log('='.repeat(60) + '\n');
  }

  private getChangedPackages(): PackageName[] {
    try {
      const changedFiles = new Set<string>();

      const addFilesFromCommand = (cmd: string) => {
        const output = execSync(cmd, {
          cwd: this.rootDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore']
        });
        for (const line of output.split('\n')) {
          const trimmed = line.trim();
          if (trimmed) {
            changedFiles.add(trimmed);
          }
        }
      };

      let baseRef: string | null = null;
      for (const candidate of ['@{u}', 'origin/main', 'HEAD~1']) {
        try {
          execSync(`git rev-parse --verify ${candidate}`, {
            cwd: this.rootDir,
            stdio: ['ignore', 'ignore', 'ignore']
          });
          baseRef = candidate;
          break;
        } catch {
          // Try next candidate
        }
      }

      if (baseRef) {
        addFilesFromCommand(`git diff --name-only ${baseRef}...HEAD`);
      }

      // Include staged and unstaged local modifications
      addFilesFromCommand('git diff --name-only');
      addFilesFromCommand('git diff --cached --name-only');

      const packages = new Set<PackageName>();
      for (const file of changedFiles) {
        if (file.startsWith('backend/')) {
          packages.add('backend');
        } else if (file === 'frontend/src/styles/tokens.css') {
          packages.add('frontend');
          packages.add('admin');
        } else if (file.startsWith('frontend/')) {
          packages.add('frontend');
        } else if (file.startsWith('admin/')) {
          packages.add('admin');
        } else if (file === '.oxlintrc.json' || file === 'scripts/pre-push.ts') {
          return [...ALL_PACKAGES];
        }
      }

      return ALL_PACKAGES.filter(pkg => packages.has(pkg));
    } catch {
      this.log('[warning] Could not determine changed packages; validating all packages', YELLOW);
      return [...ALL_PACKAGES];
    }
  }

  private async runCommand(
    command: string,
    cwd: string,
    name: string
  ): Promise<CheckResult> {
    const startTime = Date.now();

    try {
      this.log(` Running: ${name}`, BLUE);

      execSync(command, {
        cwd,
        stdio: 'inherit',
        env: { ...process.env, FORCE_COLOR: '1' }
      });

      const duration = Date.now() - startTime;
      this.log(`[check] ${name} passed (${duration}ms)`, GREEN);

      return { name, success: true, duration };
    } catch (error) {
      const duration = Date.now() - startTime;
      this.log(`[x] ${name} failed (${duration}ms)`, RED);

      return {
        name,
        success: false,
        duration,
        error: error instanceof Error ? error.message : String(error)
      };
    }
  }

  private async checkBackend(): Promise<CheckResult[]> {
    this.logSection('Backend Checks');

    const backendDir = path.join(this.rootDir, 'backend');

    if (!existsSync(backendDir)) {
      this.log('[warning] Backend directory not found, skipping', YELLOW);
      return [];
    }

    const checks: CheckResult[] = [];

    // Install dependencies - use install if frozen-lockfile fails
    const installResult = await this.runCommand(
      'bun install --frozen-lockfile 2>/dev/null || bun install',
      backendDir,
      'Backend: Install dependencies'
    );
    checks.push(installResult);

    // Skip other checks if install failed
    if (!installResult.success) {
      this.log('[warning] Skipping backend checks due to install failure', YELLOW);
      return checks;
    }

    // TypeScript type checking
    checks.push(
      await this.runCommand(
        'bun run typecheck',
        backendDir,
        'Backend: TypeScript check'
      )
    );

    // Linting
    checks.push(
      await this.runCommand(
        'bun run lint',
        backendDir,
        'Backend: Lint'
      )
    );

    // Tests
    checks.push(
      await this.runCommand(
        'bun test',
        backendDir,
        'Backend: Tests'
      )
    );

    // Build
    checks.push(
      await this.runCommand(
        'bun run build',
        backendDir,
        'Backend: Build'
      )
    );

    return checks;
  }

  private async checkFrontend(): Promise<CheckResult[]> {
    this.logSection('Frontend Checks');

    const frontendDir = path.join(this.rootDir, 'frontend');

    if (!existsSync(frontendDir)) {
      this.log('[warning] Frontend directory not found, skipping', YELLOW);
      return [];
    }

    const checks: CheckResult[] = [];

    // Install dependencies - use install if frozen-lockfile fails
    const installResult = await this.runCommand(
      'bun install --frozen-lockfile 2>/dev/null || bun install',
      frontendDir,
      'Frontend: Install dependencies'
    );
    checks.push(installResult);

    // Skip other checks if install failed
    if (!installResult.success) {
      this.log('[warning] Skipping frontend checks due to install failure', YELLOW);
      return checks;
    }

    // TypeScript type checking
    checks.push(
      await this.runCommand(
        'bun run typecheck',
        frontendDir,
        'Frontend: TypeScript check'
      )
    );

    // Linting
    checks.push(
      await this.runCommand(
        'bun run lint',
        frontendDir,
        'Frontend: Lint'
      )
    );

    // Tests
    checks.push(
      await this.runCommand(
        'bun test',
        frontendDir,
        'Frontend: Tests'
      )
    );

    // Build
    checks.push(
      await this.runCommand(
        'bun run build',
        frontendDir,
        'Frontend: Build'
      )
    );

    return checks;
  }

  private async checkAdmin(): Promise<CheckResult[]> {
    this.logSection('Admin Checks');

    const adminDir = path.join(this.rootDir, 'admin');

    if (!existsSync(adminDir)) {
      this.log('[warning] Admin directory not found, skipping', YELLOW);
      return [];
    }

    const checks: CheckResult[] = [];

    // Install dependencies - use install if frozen-lockfile fails
    const installResult = await this.runCommand(
      'bun install --frozen-lockfile 2>/dev/null || bun install',
      adminDir,
      'Admin: Install dependencies'
    );
    checks.push(installResult);

    // Skip other checks if install failed
    if (!installResult.success) {
      this.log('[warning] Skipping admin checks due to install failure', YELLOW);
      return checks;
    }

    // TypeScript type checking
    checks.push(
      await this.runCommand(
        'bun run typecheck',
        adminDir,
        'Admin: TypeScript check'
      )
    );

    // Linting
    checks.push(
      await this.runCommand(
        'bun run lint',
        adminDir,
        'Admin: Lint'
      )
    );

    // Token sync check
    checks.push(
      await this.runCommand(
        'bun run tokens:check',
        adminDir,
        'Admin: Tokens check'
      )
    );

    // Build
    checks.push(
      await this.runCommand(
        'bun run build',
        adminDir,
        'Admin: Build'
      )
    );

    return checks;
  }

  private async securityAudit(packages: PackageName[]): Promise<CheckResult[]> {
    this.logSection('Security Audit');

    const checks: CheckResult[] = [];

    const packageLabels: Record<PackageName, string> = {
      backend: 'Backend',
      frontend: 'Frontend',
      admin: 'Admin'
    };

    for (const pkg of packages) {
      const pkgDir = path.join(this.rootDir, pkg);
      const label = packageLabels[pkg];
      if (!existsSync(pkgDir)) {
        continue;
      }

      // Informational only, don't fail
      const startTime = Date.now();
      try {
        this.log(` Running: ${label} security audit`, BLUE);
        execSync('bun pm audit || true', {
          cwd: pkgDir,
          stdio: 'inherit'
        });
        const duration = Date.now() - startTime;
        this.log(`ℹ ${label} audit complete (${duration}ms)`, YELLOW);
        checks.push({ name: `${label}: Security audit`, success: true, duration });
      } catch {
        const duration = Date.now() - startTime;
        checks.push({
          name: `${label}: Security audit`,
          success: true, // Don't fail on audit
          duration,
          error: 'Audit found vulnerabilities (informational)'
        });
      }
    }

    return checks;
  }

  private printSummary() {
    this.logSection('Summary');

    const totalChecks = this.results.length;
    const passedChecks = this.results.filter(r => r.success).length;
    const failedChecks = totalChecks - passedChecks;
    const totalDuration = this.results.reduce((sum, r) => sum + r.duration, 0);

    console.log(`Total checks: ${totalChecks}`);
    this.log(`Passed: ${passedChecks}`, GREEN);
    if (failedChecks > 0) {
      this.log(`Failed: ${failedChecks}`, RED);
    }
    console.log(`Total time: ${(totalDuration / 1000).toFixed(2)}s\n`);

    if (failedChecks > 0) {
      this.logSection('Failed Checks');
      this.results
        .filter(r => !r.success)
        .forEach(r => {
          this.log(`[x] ${r.name}`, RED);
          if (r.error) {
            console.log(` ${r.error}`);
          }
        });
      console.log();
    }
  }

  async run(): Promise<boolean> {
    if (process.stdout.isTTY) {
      console.clear();
    }
    this.log('\n[rocket] Pre-Push Validation', CYAN);

    const packagesToCheck = this.changedOnly
      ? this.getChangedPackages()
      : [...ALL_PACKAGES];

    if (this.changedOnly && packagesToCheck.length === 0) {
      this.log('No package files changed (--changed). Skipping package checks.\n', YELLOW);
      return true;
    }

    this.log(
      `Running CI/CD checks locally for: ${packagesToCheck.join(', ')}...\n`,
      CYAN
    );

    const startTime = Date.now();

    const backendResults = packagesToCheck.includes('backend')
      ? await this.checkBackend()
      : [];
    const frontendResults = packagesToCheck.includes('frontend')
      ? await this.checkFrontend()
      : [];
    const adminResults = packagesToCheck.includes('admin')
      ? await this.checkAdmin()
      : [];
    const securityResults = await this.securityAudit(packagesToCheck);

    this.results = [
      ...backendResults,
      ...frontendResults,
      ...adminResults,
      ...securityResults
    ];

    const totalTime = Date.now() - startTime;

    this.printSummary();

    const allPassed = this.results.every(r => r.success);

    if (allPassed) {
      this.log('[check] All checks passed! Safe to push.', GREEN);
      this.log(`\nTotal validation time: ${(totalTime / 1000).toFixed(2)}s\n`, CYAN);
      return true;
    } else {
      this.log('[x] Some checks failed. Please fix errors before pushing.', RED);
      this.log(`\nTotal validation time: ${(totalTime / 1000).toFixed(2)}s\n`, CYAN);
      return false;
    }
  }
}

const args = process.argv.slice(2);
const changedOnly = args.includes('--changed');

// Run the validator
const validator = new PrePushValidator(changedOnly);
validator.run().then(success => {
  process.exit(success ? 0 : 1);
}).catch(error => {
  console.error(`${RED}Fatal error:${RESET}`, error);
  process.exit(1);
});
