#!/usr/bin/env bun

/**
 * Verifies parity between render.yaml, package manifests, and GitHub Actions CI.
 *
 * Checks:
 *  1. render.yaml preserves the owner-approval notice on line 1 and parses as valid YAML.
 *  2. All three production services (whyknot.live, admin.whyknot.live, whyknot.live-backend) exist.
 *  3. Each service's rootDir, package.json, and referenced `bun run <script>` commands exist.
 *  4. No secret environment variable has an inline value (all secrets must use `sync: false`).
 *  5. BUN_VERSION on every service matches packageManager in all three package.json files
 *     and bun-version in .github/workflows/ci.yml.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '..');
const RENDER_YAML_PATH = join(REPO_ROOT, 'render.yaml');
const CI_WORKFLOW_PATH = join(REPO_ROOT, '.github', 'workflows', 'ci.yml');

const EXPECTED_OWNER_NOTICE =
  '# Repository configuration only. Applying this to an existing service requires owner approval.';

const EXPECTED_SERVICES = [
  {
    name: 'whyknot.live',
    rootDir: 'frontend',
    runtime: 'static',
    autoDeployTrigger: 'checksPass',
  },
  {
    name: 'admin.whyknot.live',
    rootDir: 'admin',
    runtime: 'static',
    autoDeployTrigger: 'commit',
  },
  {
    name: 'whyknot.live-backend',
    rootDir: 'backend',
    runtime: 'node',
    startCommand: './whyknot-backend',
    healthCheckPath: '/health',
    autoDeployTrigger: 'checksPass',
  },
];

const PACKAGES = ['frontend', 'backend', 'admin'];

const KNOWN_SECRET_KEYS = new Set([
  'MONGODB_URI',
  'ADMIN_PASSWORD_HASH',
  'ADMIN_PASSWORD_PEPPER',
  'ADMIN_JWT_SECRET',
  'MAKER_SESSION_SECRET',
  'REDIS_URL',
  'SMTP_USER',
  'SMTP_PASS',
  'RAZORPAY_KEY_ID',
  'RAZORPAY_KEY_SECRET',
  'RAZORPAY_WEBHOOK_SECRET',
  'RESEND_API_KEY',
  'MAIL_INBOUND_SECRET',
  'BREVO_API_KEY',
]);

const REQUIRED_BACKEND_SYNC_FALSE_KEYS = [
  'MONGODB_URI',
  'MONGODB_DB',
  'ADMIN_PASSWORD_HASH',
  'ADMIN_JWT_SECRET',
];

const SECRET_KEY_PATTERN = /(_SECRET|_KEY|_TOKEN|_PASSWORD|_HASH|_PEPPER|_PASS|_URI|^REDIS_URL)$/i;

const errors = [];

function fail(message) {
  errors.push(message);
}

function parseYaml(filePath, rawContent) {
  if (typeof globalThis.Bun?.YAML?.parse !== 'function') {
    throw new Error('This script requires Bun with built-in Bun.YAML.parse (Bun >= 1.4.4).');
  }
  try {
    return globalThis.Bun.YAML.parse(rawContent);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    fail(`${filePath}: failed to parse YAML (${detail})`);
    return null;
  }
}

function extractBunRunScripts(command) {
  if (typeof command !== 'string') return [];
  const matches = [];
  const regex = /(?:^|&&|;|\|\|)\s*bun\s+run\s+([a-zA-Z0-9:_-]+)/g;
  for (const match of command.matchAll(regex)) {
    matches.push(match[1]);
  }
  return matches;
}

function isSecretKey(key) {
  return KNOWN_SECRET_KEYS.has(key) || SECRET_KEY_PATTERN.test(key);
}

// 1. Read and parse package.json manifests for canonical Bun version
const packageVersions = new Map();
const packageManifests = new Map();

for (const pkg of PACKAGES) {
  const pkgPath = join(REPO_ROOT, pkg, 'package.json');
  if (!existsSync(pkgPath)) {
    fail(`${pkg}/package.json: file does not exist`);
    continue;
  }
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(pkgPath, 'utf8'));
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    fail(`${pkg}/package.json: invalid JSON (${detail})`);
    continue;
  }
  packageManifests.set(pkg, manifest);

  const pm = manifest.packageManager;
  const match = typeof pm === 'string' ? pm.match(/^bun@(\d+\.\d+\.\d+)$/) : null;
  if (!match) {
    fail(`${pkg}/package.json: expected packageManager "bun@<x.y.z>", found ${JSON.stringify(pm)}`);
    continue;
  }
  packageVersions.set(pkg, match[1]);
}

const uniquePackageVersions = new Set(packageVersions.values());
let expectedBunVersion = null;
if (uniquePackageVersions.size === 1) {
  [expectedBunVersion] = uniquePackageVersions;
} else if (uniquePackageVersions.size > 1) {
  const summary = [...packageVersions.entries()]
    .map(([pkg, ver]) => `${pkg}/package.json=${ver}`)
    .join(', ');
  fail(`Bun version mismatch across package manifests: ${summary}`);
}

// 2. Read and parse .github/workflows/ci.yml for bun-version parity
if (!existsSync(CI_WORKFLOW_PATH)) {
  fail('.github/workflows/ci.yml: file does not exist');
} else {
  const ciRaw = readFileSync(CI_WORKFLOW_PATH, 'utf8');
  const ciWorkflow = parseYaml('.github/workflows/ci.yml', ciRaw);
  if (ciWorkflow && typeof ciWorkflow === 'object') {
    const jobs = ciWorkflow.jobs && typeof ciWorkflow.jobs === 'object' ? ciWorkflow.jobs : {};
    let setupBunCount = 0;

    for (const [jobId, job] of Object.entries(jobs)) {
      const steps = Array.isArray(job?.steps) ? job.steps : [];
      for (const step of steps) {
        if (typeof step?.uses === 'string' && step.uses.startsWith('oven-sh/setup-bun@')) {
          setupBunCount += 1;
          const ciBunVersion = step.with?.['bun-version'];
          if (typeof ciBunVersion !== 'string' || !ciBunVersion.trim()) {
            fail(`.github/workflows/ci.yml (job "${jobId}"): oven-sh/setup-bun is missing with.bun-version`);
          } else if (expectedBunVersion && ciBunVersion !== expectedBunVersion) {
            fail(
              `.github/workflows/ci.yml (job "${jobId}"): bun-version "${ciBunVersion}" does not match packageManager "${expectedBunVersion}"`
            );
          }
        }
      }
    }

    if (setupBunCount === 0) {
      fail('.github/workflows/ci.yml: no oven-sh/setup-bun step found');
    }
  }
}

// 3. Read and parse render.yaml
if (!existsSync(RENDER_YAML_PATH)) {
  fail('render.yaml: file does not exist');
} else {
  const renderRaw = readFileSync(RENDER_YAML_PATH, 'utf8');
  const firstLine = renderRaw.split(/\r?\n/, 1)[0];
  if (firstLine !== EXPECTED_OWNER_NOTICE) {
    fail(
      `render.yaml: line 1 must be "${EXPECTED_OWNER_NOTICE}", found ${JSON.stringify(firstLine)}`
    );
  }

  const blueprint = parseYaml('render.yaml', renderRaw);
  const services = Array.isArray(blueprint?.services) ? blueprint.services : null;

  if (!services || services.length === 0) {
    fail('render.yaml: expected a non-empty "services" list');
  } else {
    const servicesByName = new Map();
    for (const service of services) {
      if (!service || typeof service !== 'object' || typeof service.name !== 'string') {
        fail('render.yaml: every service entry must define a string "name"');
        continue;
      }
      if (servicesByName.has(service.name)) {
        fail(`render.yaml: duplicate service name "${service.name}"`);
      }
      servicesByName.set(service.name, service);
    }

    // Verify all three expected services exist and match core attributes
    for (const expected of EXPECTED_SERVICES) {
      const service = servicesByName.get(expected.name);
      if (!service) {
        fail(`render.yaml: missing required service "${expected.name}"`);
        continue;
      }

      if (service.rootDir !== expected.rootDir) {
        fail(
          `render.yaml (${expected.name}): expected rootDir "${expected.rootDir}", found ${JSON.stringify(service.rootDir)}`
        );
      }

      if (expected.runtime && service.runtime !== expected.runtime) {
        fail(
          `render.yaml (${expected.name}): expected runtime "${expected.runtime}", found ${JSON.stringify(service.runtime)}`
        );
      }

      if (expected.autoDeployTrigger && service.autoDeployTrigger !== expected.autoDeployTrigger) {
        fail(
          `render.yaml (${expected.name}): expected autoDeployTrigger "${expected.autoDeployTrigger}", found ${JSON.stringify(service.autoDeployTrigger)}`
        );
      }

      if (expected.startCommand && service.startCommand !== expected.startCommand) {
        fail(
          `render.yaml (${expected.name}): expected startCommand "${expected.startCommand}", found ${JSON.stringify(service.startCommand)}`
        );
      }

      if (expected.healthCheckPath && service.healthCheckPath !== expected.healthCheckPath) {
        fail(
          `render.yaml (${expected.name}): expected healthCheckPath "${expected.healthCheckPath}", found ${JSON.stringify(service.healthCheckPath)}`
        );
      }
    }

    // Validate every declared service's rootDir, scripts, envVars, secrets, and BUN_VERSION
    for (const service of services) {
      const name = service?.name ?? '<unnamed>';

      // Verify rootDir and referenced package.json scripts
      if (typeof service.rootDir !== 'string' || !service.rootDir.trim()) {
        fail(`render.yaml (${name}): missing rootDir`);
      } else {
        const rootDirPath = join(REPO_ROOT, service.rootDir);
        if (!existsSync(rootDirPath)) {
          fail(`render.yaml (${name}): rootDir "${service.rootDir}" does not exist`);
        } else {
          const pkgJsonPath = join(rootDirPath, 'package.json');
          if (!existsSync(pkgJsonPath)) {
            fail(`render.yaml (${name}): ${service.rootDir}/package.json does not exist`);
          } else {
            const manifest =
              packageManifests.get(service.rootDir) ??
              JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
            const scripts = manifest.scripts && typeof manifest.scripts === 'object' ? manifest.scripts : {};

            for (const field of ['buildCommand', 'startCommand']) {
              const referencedScripts = extractBunRunScripts(service[field]);
              for (const scriptName of referencedScripts) {
                if (typeof scripts[scriptName] !== 'string') {
                  fail(
                    `render.yaml (${name}): ${field} references "bun run ${scriptName}", which is not defined in ${service.rootDir}/package.json`
                  );
                }
              }
            }
          }
        }
      }

      // Verify envVars
      const envVars = Array.isArray(service.envVars) ? service.envVars : null;
      if (!envVars) {
        fail(`render.yaml (${name}): missing envVars array`);
        continue;
      }

      const envByKey = new Map();
      for (const entry of envVars) {
        if (!entry || typeof entry !== 'object' || typeof entry.key !== 'string' || !entry.key.trim()) {
          fail(`render.yaml (${name}): every envVars entry must define a string "key"`);
          continue;
        }
        if (envByKey.has(entry.key)) {
          fail(`render.yaml (${name}): duplicate envVar key "${entry.key}"`);
        }
        envByKey.set(entry.key, entry);

        const hasInlineValue =
          Object.prototype.hasOwnProperty.call(entry, 'value') && entry.value !== undefined;

        if (isSecretKey(entry.key)) {
          if (hasInlineValue) {
            fail(
              `render.yaml (${name}): secret envVar "${entry.key}" must not have an inline value; use "sync: false"`
            );
          }
          if (entry.sync !== false) {
            fail(
              `render.yaml (${name}): secret envVar "${entry.key}" must set "sync: false"`
            );
          }
        }
      }

      // Verify BUN_VERSION parity
      const bunVersionEntry = envByKey.get('BUN_VERSION');
      if (!bunVersionEntry || typeof bunVersionEntry.value !== 'string') {
        fail(`render.yaml (${name}): missing string envVar BUN_VERSION`);
      } else if (expectedBunVersion && bunVersionEntry.value !== expectedBunVersion) {
        fail(
          `render.yaml (${name}): BUN_VERSION "${bunVersionEntry.value}" does not match packageManager "${expectedBunVersion}"`
        );
      }

      // Verify required backend secret keys are declared with sync: false
      if (name === 'whyknot.live-backend') {
        for (const requiredKey of REQUIRED_BACKEND_SYNC_FALSE_KEYS) {
          const entry = envByKey.get(requiredKey);
          if (!entry) {
            fail(`render.yaml (${name}): missing required dashboard-managed envVar "${requiredKey}"`);
          } else if (entry.sync !== false || Object.prototype.hasOwnProperty.call(entry, 'value')) {
            fail(
              `render.yaml (${name}): required envVar "${requiredKey}" must use "sync: false" with no inline value`
            );
          }
        }
      }
    }
  }
}

if (errors.length > 0) {
  console.error('Render blueprint parity check failed:\n');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log(
  `Render blueprint parity check passed (Bun ${expectedBunVersion}, ${EXPECTED_SERVICES.length} services verified, 0 inline secrets).`
);
