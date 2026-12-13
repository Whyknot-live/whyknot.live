#!/usr/bin/env bun

/**
 * Post-deployment live HTTP smoke tests for WhyKnot production services.
 *
 * Usage:
 *   bun scripts/smoke-test.ts
 *
 * Optional environment overrides:
 *   SMOKE_API_BASE_URL    (default: https://api.whyknot.live)
 *   SMOKE_PUBLIC_BASE_URL (default: https://www.whyknot.live)
 *   SMOKE_ADMIN_BASE_URL  (default: https://admin.whyknot.live)
 *   SMOKE_MAX_ATTEMPTS    (default: 6)
 *   SMOKE_RETRY_DELAY_MS  (default: 10000)
 *   SMOKE_TIMEOUT_MS      (default: 15000)
 */

export interface SmokeTestConfig {
  apiBaseUrl: string;
  publicBaseUrl: string;
  adminBaseUrl: string;
  maxAttempts: number;
  retryDelayMs: number;
  timeoutMs: number;
}

export interface SmokeCheck {
  name: string;
  method: 'GET' | 'PATCH';
  url: string;
  headers?: Record<string, string>;
  body?: string;
  validate: (status: number, rawBody: string) => string | null;
}

export interface SmokeCheckResult {
  name: string;
  url: string;
  method: string;
  passed: boolean;
  attempts: number;
  status?: number;
  error?: string;
}

const DEFAULT_API_BASE_URL = 'https://api.whyknot.live';
const DEFAULT_PUBLIC_BASE_URL = 'https://www.whyknot.live';
const DEFAULT_ADMIN_BASE_URL = 'https://admin.whyknot.live';
const DEFAULT_MAX_ATTEMPTS = 6;
const DEFAULT_RETRY_DELAY_MS = 10_000;
const DEFAULT_TIMEOUT_MS = 15_000;

function parsePositiveInt(value: string | undefined, fallback: number, name: string): number {
  if (value === undefined || value.trim() === '') {
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid ${name}: expected a positive integer, received "${value}"`);
  }
  return parsed;
}

function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function parseSmokeConfig(
  env: Record<string, string | undefined> = process.env
): SmokeTestConfig {
  return {
    apiBaseUrl: normalizeBaseUrl(env.SMOKE_API_BASE_URL || DEFAULT_API_BASE_URL),
    publicBaseUrl: normalizeBaseUrl(env.SMOKE_PUBLIC_BASE_URL || DEFAULT_PUBLIC_BASE_URL),
    adminBaseUrl: normalizeBaseUrl(env.SMOKE_ADMIN_BASE_URL || DEFAULT_ADMIN_BASE_URL),
    maxAttempts: parsePositiveInt(env.SMOKE_MAX_ATTEMPTS, DEFAULT_MAX_ATTEMPTS, 'SMOKE_MAX_ATTEMPTS'),
    retryDelayMs: parsePositiveInt(
      env.SMOKE_RETRY_DELAY_MS,
      DEFAULT_RETRY_DELAY_MS,
      'SMOKE_RETRY_DELAY_MS'
    ),
    timeoutMs: parsePositiveInt(env.SMOKE_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 'SMOKE_TIMEOUT_MS'),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function buildChecks(config: SmokeTestConfig): SmokeCheck[] {
  return [
    {
      name: 'API health check (200 + ok: true)',
      method: 'GET',
      url: `${config.apiBaseUrl}/health`,
      validate: (status, rawBody) => {
        if (status !== 200) {
          return `Expected HTTP 200, received HTTP ${status} (${rawBody.slice(0, 200)})`;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawBody);
        } catch {
          return `Expected valid JSON response, received: ${rawBody.slice(0, 200)}`;
        }
        if (!isRecord(parsed) || parsed.ok !== true) {
          return `Expected JSON with ok: true, received: ${rawBody.slice(0, 200)}`;
        }
        return null;
      },
    },
    {
      name: 'Public screener page (200)',
      method: 'GET',
      url: `${config.publicBaseUrl}/screener/`,
      validate: (status) => (status === 200 ? null : `Expected HTTP 200, received HTTP ${status}`),
    },
    {
      name: 'Admin dashboard (200)',
      method: 'GET',
      url: `${config.adminBaseUrl}/`,
      validate: (status) => (status === 200 ? null : `Expected HTTP 200, received HTTP ${status}`),
    },
    {
      name: 'Payments config endpoint (200 + valid JSON)',
      method: 'GET',
      url: `${config.apiBaseUrl}/api/payments/config`,
      validate: (status, rawBody) => {
        if (status !== 200) {
          return `Expected HTTP 200, received HTTP ${status} (${rawBody.slice(0, 200)})`;
        }
        try {
          const parsed: unknown = JSON.parse(rawBody);
          if (parsed === null || typeof parsed !== 'object') {
            return `Expected JSON object, received: ${rawBody.slice(0, 200)}`;
          }
        } catch {
          return `Expected valid JSON response, received: ${rawBody.slice(0, 200)}`;
        }
        return null;
      },
    },
    {
      name: 'Submissions PATCH auth enforcement (401)',
      method: 'PATCH',
      url: `${config.apiBaseUrl}/api/submissions/anything`,
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ tagline: 'smoke-test' }),
      validate: (status, rawBody) =>
        status === 401
          ? null
          : `Expected HTTP 401, received HTTP ${status} (${rawBody.slice(0, 200)})`,
    },
  ];
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function executeCheckWithRetries(
  check: SmokeCheck,
  config: SmokeTestConfig
): Promise<SmokeCheckResult> {
  let lastError = 'Unknown error';
  let lastStatus: number | undefined;

  for (let attempt = 1; attempt <= config.maxAttempts; attempt++) {
    try {
      const response = await fetch(check.url, {
        method: check.method,
        headers: check.headers,
        body: check.body,
        signal: AbortSignal.timeout(config.timeoutMs),
      });

      const rawBody = await response.text();
      lastStatus = response.status;

      const validationError = check.validate(response.status, rawBody);
      if (validationError === null) {
        return {
          name: check.name,
          url: check.url,
          method: check.method,
          passed: true,
          attempts: attempt,
          status: response.status,
        };
      }

      lastError = validationError;
    } catch (error) {
      lastStatus = undefined;
      lastError = error instanceof Error ? error.message : String(error);
    }

    if (attempt < config.maxAttempts) {
      console.warn(
        `[smoke] Attempt ${attempt}/${config.maxAttempts} failed for "${check.name}": ${lastError}. Retrying in ${config.retryDelayMs}ms...`
      );
      await sleep(config.retryDelayMs);
    }
  }

  return {
    name: check.name,
    url: check.url,
    method: check.method,
    passed: false,
    attempts: config.maxAttempts,
    status: lastStatus,
    error: lastError,
  };
}

export async function runSmokeTests(config: SmokeTestConfig): Promise<SmokeCheckResult[]> {
  const checks = buildChecks(config);
  console.info(
    `[smoke] Running ${checks.length} live smoke checks (max ${config.maxAttempts} attempts, ${config.retryDelayMs}ms retry delay)...`
  );

  const results: SmokeCheckResult[] = [];
  for (const check of checks) {
    const result = await executeCheckWithRetries(check, config);
    results.push(result);
    if (result.passed) {
      console.info(
        `[PASS] ${result.name} (${result.method} ${result.url} -> HTTP ${result.status}, attempt ${result.attempts}/${config.maxAttempts})`
      );
    } else {
      console.error(
        `[FAIL] ${result.name} (${result.method} ${result.url}, ${result.attempts} attempts): ${result.error}`
      );
    }
  }

  return results;
}

export async function main(
  env: Record<string, string | undefined> = process.env
): Promise<number> {
  let config: SmokeTestConfig;
  try {
    config = parseSmokeConfig(env);
  } catch (error) {
    console.error(`[smoke] Configuration error: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  const results = await runSmokeTests(config);
  const failedCount = results.filter((result) => !result.passed).length;

  console.info('\n=== Smoke Test Summary ===');
  console.info(`Passed: ${results.length - failedCount}/${results.length}`);

  if (failedCount > 0) {
    console.error(`Failed: ${failedCount}/${results.length}`);
    return 1;
  }

  console.info('All smoke tests passed.');
  return 0;
}

if (import.meta.main) {
  const exitCode = await main();
  process.exit(exitCode);
}
