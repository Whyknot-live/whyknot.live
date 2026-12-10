#!/usr/bin/env node

/**
 * Development setup script
 * Run this to check your local environment before deploying
 */

import { exec } from 'child_process';
import { promisify } from 'util';
import { existsSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';

const execAsync = promisify(exec);
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const rootDir = resolve(__dirname, '..');

const checks = {
  passed: [],
  failed: [],
  warnings: []
};

async function runCheck(name, checkFn) {
  try {
    await checkFn();
    checks.passed.push(name);
    console.log(`✓ ${name}`);
  } catch (error) {
    checks.failed.push({ name, error: error.message });
    console.error(`✗ ${name}: ${error.message}`);
  }
}

async function runWarning(name, checkFn) {
  try {
    await checkFn();
  } catch (error) {
    checks.warnings.push({ name, message: error.message });
    console.warn(`⚠ ${name}: ${error.message}`);
  }
}

console.log('🔍 Running pre-deployment checks...\n');

// Check Node version
await runCheck('Node.js version >= 20', async () => {
  const { stdout } = await execAsync('node --version');
  const version = parseInt(stdout.trim().slice(1).split('.')[0], 10);
  if (version < 20) {
    throw new Error(`Node ${version} found, need >= 20`);
  }
});

// Check Bun availability
await runCheck('Bun is installed', async () => {
  try {
    await execAsync('bun --version');
  } catch {
    throw new Error('Bun not found in PATH. Install from https://bun.sh');
  }
});

// Check if backend .env exists
await runCheck('Backend .env file exists', async () => {
  const envPath = join(rootDir, 'backend', '.env');
  if (!existsSync(envPath)) {
    throw new Error('Create backend/.env from backend/.env.example');
  }
});

const packages = [
  { dir: 'backend', label: 'Backend' },
  { dir: 'frontend', label: 'Frontend' },
  { dir: 'admin', label: 'Admin' }
];

// Check if dependencies are installed for all packages
for (const pkg of packages) {
  await runCheck(`${pkg.label} dependencies installed`, async () => {
    const nodeModulesPath = join(rootDir, pkg.dir, 'node_modules');
    if (!existsSync(nodeModulesPath)) {
      throw new Error(`Run: cd ${pkg.dir} && bun install`);
    }
  });
}

// Check TypeScript typecheck and lint for all packages
for (const pkg of packages) {
  const pkgDir = join(rootDir, pkg.dir);

  await runCheck(`${pkg.label} TypeScript compiles`, async () => {
    try {
      await execAsync('bun run typecheck', { cwd: pkgDir });
    } catch {
      throw new Error(`${pkg.label} typecheck failed (run: cd ${pkg.dir} && bun run typecheck)`);
    }
  });

  await runCheck(`${pkg.label} lint passes`, async () => {
    try {
      await execAsync('bun run lint', { cwd: pkgDir });
    } catch {
      throw new Error(`${pkg.label} lint failed (run: cd ${pkg.dir} && bun run lint)`);
    }
  });
}

// Warnings for optional services
await runWarning('MongoDB connection', async () => {
  // This is optional for the check script
  throw new Error('Make sure MongoDB is running (local or Atlas)');
});

await runWarning('Redis connection', async () => {
  // This is optional for the check script
  throw new Error('Redis is optional but recommended for production');
});

// Summary
console.log('\n' + '='.repeat(50));
console.log('📊 Summary:');
console.log(`✓ Passed: ${checks.passed.length}`);
console.log(`✗ Failed: ${checks.failed.length}`);
console.log(`⚠ Warnings: ${checks.warnings.length}`);

if (checks.failed.length > 0) {
  console.log('\n❌ Failed checks:');
  checks.failed.forEach(({ name, error }) => {
    console.log(`  - ${name}: ${error}`);
  });
  process.exit(1);
}

if (checks.warnings.length > 0) {
  console.log('\n⚠️  Warnings:');
  checks.warnings.forEach(({ name, message }) => {
    console.log(`  - ${name}: ${message}`);
  });
}

console.log('\n✅ All critical checks passed!');
console.log('\n📚 Next steps:');
console.log('  1. Start MongoDB and Redis (if using locally)');
console.log('  2. Run backend: cd backend && bun run dev');
console.log('  3. Run frontend: cd frontend && bun run dev');
console.log('  4. Run admin: cd admin && bun run dev');
console.log('  5. Test API: curl http://localhost:10000/health');
console.log('  6. Open browser: http://localhost:4321');
console.log('\n🚀 Ready to deploy? See docs/DEPLOYMENT.md');
