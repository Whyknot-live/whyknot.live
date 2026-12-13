#!/usr/bin/env bun

/**
 * Trigger Render deployments for all WhyKnot services via the Render v1 API
 * and poll until every service reaches the `live` state.
 *
 * Usage:
 *   bun scripts/deploy-render.ts --env production
 *   bun scripts/deploy-render.ts --env staging
 */

export type DeployEnvironment = 'production' | 'staging';

export interface RenderServiceTarget {
  name: string;
  envVar: string;
  serviceId: string;
}

export interface DeployConfig {
  environment: DeployEnvironment;
  apiKey: string;
  ownerId?: string;
  commitId?: string;
  apiBaseUrl: string;
  pollIntervalMs: number;
  deployTimeoutMs: number;
  requestTimeoutMs: number;
  services: RenderServiceTarget[];
}

export interface DeployResult {
  service: RenderServiceTarget;
  deployId?: string;
  status: string;
  success: boolean;
  error?: string;
  logs?: string[];
}

const DEFAULT_API_BASE_URL = 'https://api.render.com';
const DEFAULT_POLL_INTERVAL_MS = 10_000;
const DEFAULT_DEPLOY_TIMEOUT_MS = 15 * 60 * 1000; // 15 minutes
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const MAX_CONSECUTIVE_POLL_ERRORS = 3;

const TERMINAL_FAILURE_STATUSES = new Set([
  'build_failed',
  'update_failed',
  'pre_deploy_failed',
  'canceled',
  'deactivated',
]);

const PRODUCTION_SERVICE_SPECS = [
  { name: 'whyknot.live', envVar: 'RENDER_SERVICE_ID_PUBLIC' },
  { name: 'admin.whyknot.live', envVar: 'RENDER_SERVICE_ID_ADMIN' },
  { name: 'whyknot.live-backend', envVar: 'RENDER_SERVICE_ID_BACKEND' },
] as const;

const STAGING_SERVICE_SPECS = [
  { name: 'whyknot.live (staging)', envVar: 'RENDER_STAGING_SERVICE_ID_PUBLIC' },
  { name: 'admin.whyknot.live (staging)', envVar: 'RENDER_STAGING_SERVICE_ID_ADMIN' },
  { name: 'whyknot.live-backend (staging)', envVar: 'RENDER_STAGING_SERVICE_ID_BACKEND' },
] as const;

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

export function sanitizeSecret(text: string, secret: string): string {
  if (!secret) {
    return text;
  }
  return text.split(secret).join('[REDACTED]');
}

export function parseEnvironmentArg(
  argv: string[],
  env: Record<string, string | undefined>
): DeployEnvironment {
  let rawEnv: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--env' && i + 1 < argv.length) {
      rawEnv = argv[i + 1];
      i++;
    } else if (arg.startsWith('--env=')) {
      rawEnv = arg.slice('--env='.length);
    }
  }

  const resolved = (rawEnv ?? env.DEPLOY_ENV ?? 'production').trim().toLowerCase();
  if (resolved !== 'production' && resolved !== 'staging') {
    throw new Error(`Invalid deploy environment "${resolved}". Expected "production" or "staging".`);
  }
  return resolved;
}

export function parseConfig(
  argv: string[] = process.argv.slice(2),
  env: Record<string, string | undefined> = process.env
): DeployConfig {
  const environment = parseEnvironmentArg(argv, env);
  const specs = environment === 'production' ? PRODUCTION_SERVICE_SPECS : STAGING_SERVICE_SPECS;

  const missingVars: string[] = [];
  const apiKey = env.RENDER_API_KEY?.trim() ?? '';
  if (!apiKey) {
    missingVars.push('RENDER_API_KEY');
  }

  const services: RenderServiceTarget[] = [];
  for (const spec of specs) {
    const serviceId = env[spec.envVar]?.trim() ?? '';
    if (!serviceId) {
      missingVars.push(spec.envVar);
    } else {
      services.push({
        name: spec.name,
        envVar: spec.envVar,
        serviceId,
      });
    }
  }

  if (missingVars.length > 0) {
    const hint =
      environment === 'staging'
        ? 'No active staging Render services are configured. Provision staging services on Render and set the staging service ID environment variables before deploying staging.'
        : 'Configure these variables in the restricted CircleCI `render-production` context (see docs/DEPLOYMENT.md and docs/CIRCLECI.md).';

    throw new Error(
      `Cannot deploy to ${environment}: missing required environment variable(s): ${missingVars.join(', ')}.\n${hint}`
    );
  }

  const ownerId = env.RENDER_OWNER_ID?.trim() || undefined;
  const commitId = env.CIRCLE_SHA1?.trim() || undefined;
  const apiBaseUrl = (env.RENDER_API_BASE_URL?.trim() || DEFAULT_API_BASE_URL).replace(/\/+$/, '');
  const pollIntervalMs = parsePositiveInt(
    env.RENDER_POLL_INTERVAL_MS,
    DEFAULT_POLL_INTERVAL_MS,
    'RENDER_POLL_INTERVAL_MS'
  );
  const deployTimeoutMs = parsePositiveInt(
    env.RENDER_DEPLOY_TIMEOUT_MS,
    DEFAULT_DEPLOY_TIMEOUT_MS,
    'RENDER_DEPLOY_TIMEOUT_MS'
  );
  const requestTimeoutMs = parsePositiveInt(
    env.RENDER_REQUEST_TIMEOUT_MS,
    DEFAULT_REQUEST_TIMEOUT_MS,
    'RENDER_REQUEST_TIMEOUT_MS'
  );

  return {
    environment,
    apiKey,
    ownerId,
    commitId,
    apiBaseUrl,
    pollIntervalMs,
    deployTimeoutMs,
    requestTimeoutMs,
    services,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function extractDeployFields(payload: unknown): { id?: string; status?: string } {
  if (!isRecord(payload)) {
    return {};
  }
  const candidate = isRecord(payload.deploy) ? payload.deploy : payload;
  const id = typeof candidate.id === 'string' ? candidate.id : undefined;
  const status = typeof candidate.status === 'string' ? candidate.status : undefined;
  return { id, status };
}

function extractLogLines(payload: unknown): string[] {
  let entries: unknown[] = [];
  if (Array.isArray(payload)) {
    entries = payload;
  } else if (isRecord(payload) && Array.isArray(payload.logs)) {
    entries = payload.logs;
  }

  return entries
    .map((entry) => {
      if (typeof entry === 'string') {
        return entry;
      }
      if (!isRecord(entry)) {
        return '';
      }
      const timestamp = typeof entry.timestamp === 'string' ? `[${entry.timestamp}] ` : '';
      const message =
        typeof entry.message === 'string'
          ? entry.message
          : typeof entry.text === 'string'
            ? entry.text
            : JSON.stringify(entry);
      return `${timestamp}${message}`;
    })
    .filter((line) => line.length > 0);
}

async function renderFetchJson(
  url: string,
  init: RequestInit,
  apiKey: string,
  requestTimeoutMs: number
): Promise<{ status: number; ok: boolean; body: unknown; rawText: string }> {
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(requestTimeoutMs),
  });

  const rawText = await response.text();
  let body: unknown = undefined;
  if (rawText.trim().length > 0) {
    try {
      body = JSON.parse(rawText);
    } catch {
      body = undefined;
    }
  }

  return {
    status: response.status,
    ok: response.ok,
    body,
    rawText: sanitizeSecret(rawText, apiKey),
  };
}

export async function triggerDeploy(
  config: DeployConfig,
  service: RenderServiceTarget
): Promise<{ deployId: string; status: string }> {
  const url = `${config.apiBaseUrl}/v1/services/${encodeURIComponent(service.serviceId)}/deploys`;
  const payload: Record<string, string> = {
    clearCache: 'do_not_clear',
  };
  if (config.commitId) {
    payload.commitId = config.commitId;
  }

  const res = await renderFetchJson(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    config.apiKey,
    config.requestTimeoutMs
  );

  if (!res.ok) {
    throw new Error(
      `Failed to trigger deploy for ${service.name} (${service.serviceId}): HTTP ${res.status} - ${res.rawText.slice(0, 500)}`
    );
  }

  const { id, status } = extractDeployFields(res.body);
  if (!id) {
    throw new Error(
      `Render API did not return a deploy id for ${service.name} (${service.serviceId}): ${res.rawText.slice(0, 500)}`
    );
  }

  return {
    deployId: id,
    status: status ?? 'created',
  };
}

export async function fetchBuildLogs(
  config: DeployConfig,
  service: RenderServiceTarget
): Promise<string[]> {
  if (!config.ownerId) {
    return [
      'RENDER_OWNER_ID is not set; skipping Render build log fetch. Set RENDER_OWNER_ID in the CircleCI context to include build logs automatically.',
    ];
  }

  const params = new URLSearchParams({
    ownerId: config.ownerId,
    type: 'build',
    resource: service.serviceId,
    limit: '100',
  });
  const url = `${config.apiBaseUrl}/v1/logs?${params.toString()}`;

  try {
    const res = await renderFetchJson(
      url,
      { method: 'GET' },
      config.apiKey,
      config.requestTimeoutMs
    );

    if (!res.ok) {
      return [
        `Could not fetch build logs for ${service.name} (${service.serviceId}): HTTP ${res.status} - ${res.rawText.slice(0, 300)}`,
      ];
    }

    const lines = extractLogLines(res.body);
    return lines.length > 0 ? lines : ['(No build log entries returned by Render API)'];
  } catch (error) {
    const message = sanitizeSecret(
      error instanceof Error ? error.message : String(error),
      config.apiKey
    );
    return [`Error fetching build logs for ${service.name}: ${message}`];
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function pollDeploy(
  config: DeployConfig,
  service: RenderServiceTarget,
  deployId: string,
  initialStatus: string
): Promise<DeployResult> {
  const deadline = Date.now() + config.deployTimeoutMs;
  const pollUrl = `${config.apiBaseUrl}/v1/services/${encodeURIComponent(service.serviceId)}/deploys/${encodeURIComponent(deployId)}`;

  let currentStatus = initialStatus;
  let consecutiveErrors = 0;

  while (true) {
    if (currentStatus === 'live') {
      return {
        service,
        deployId,
        status: 'live',
        success: true,
      };
    }

    if (TERMINAL_FAILURE_STATUSES.has(currentStatus)) {
      const logs = await fetchBuildLogs(config, service);
      return {
        service,
        deployId,
        status: currentStatus,
        success: false,
        error: `Deploy ${deployId} for ${service.name} ended with status "${currentStatus}".`,
        logs,
      };
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      const logs = await fetchBuildLogs(config, service);
      return {
        service,
        deployId,
        status: 'timeout',
        success: false,
        error: `Deploy ${deployId} for ${service.name} timed out after ${config.deployTimeoutMs}ms (last status: "${currentStatus}").`,
        logs,
      };
    }

    await sleep(Math.min(config.pollIntervalMs, remainingMs));

    try {
      const res = await renderFetchJson(
        pollUrl,
        { method: 'GET' },
        config.apiKey,
        config.requestTimeoutMs
      );

      if (!res.ok) {
        consecutiveErrors++;
        if (consecutiveErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
          const logs = await fetchBuildLogs(config, service);
          return {
            service,
            deployId,
            status: 'poll_error',
            success: false,
            error: `Polling deploy ${deployId} for ${service.name} failed ${consecutiveErrors} times: HTTP ${res.status} - ${res.rawText.slice(0, 300)}`,
            logs,
          };
        }
        console.warn(
          `[deploy] Transient HTTP ${res.status} polling ${service.name} (${deployId}); retrying (${consecutiveErrors}/${MAX_CONSECUTIVE_POLL_ERRORS})`
        );
        continue;
      }

      consecutiveErrors = 0;
      const { status } = extractDeployFields(res.body);
      if (status && status !== currentStatus) {
        console.info(`[deploy] ${service.name} (${deployId}): ${currentStatus} -> ${status}`);
        currentStatus = status;
      }
    } catch (error) {
      consecutiveErrors++;
      const message = sanitizeSecret(
        error instanceof Error ? error.message : String(error),
        config.apiKey
      );
      if (consecutiveErrors >= MAX_CONSECUTIVE_POLL_ERRORS) {
        const logs = await fetchBuildLogs(config, service);
        return {
          service,
          deployId,
          status: 'poll_error',
          success: false,
          error: `Polling deploy ${deployId} for ${service.name} failed ${consecutiveErrors} times: ${message}`,
          logs,
        };
      }
      console.warn(
        `[deploy] Transient error polling ${service.name} (${deployId}): ${message}; retrying (${consecutiveErrors}/${MAX_CONSECUTIVE_POLL_ERRORS})`
      );
    }
  }
}

export async function deployAllServices(config: DeployConfig): Promise<DeployResult[]> {
  console.info(
    `[deploy] Starting Render ${config.environment} deployment for ${config.services.length} service(s)` +
      (config.commitId ? ` at commit ${config.commitId}` : '')
  );

  const triggered = await Promise.all(
    config.services.map(async (service): Promise<{ service: RenderServiceTarget; deployId?: string; initialStatus?: string; triggerError?: string }> => {
      try {
        console.info(`[deploy] Triggering ${service.name} (${service.serviceId})...`);
        const { deployId, status } = await triggerDeploy(config, service);
        console.info(`[deploy] Triggered ${service.name}: deploy=${deployId} status=${status}`);
        return { service, deployId, initialStatus: status };
      } catch (error) {
        const message = sanitizeSecret(
          error instanceof Error ? error.message : String(error),
          config.apiKey
        );
        console.error(`[deploy] ${message}`);
        return { service, triggerError: message };
      }
    })
  );

  const results = await Promise.all(
    triggered.map(async (item): Promise<DeployResult> => {
      if (item.triggerError || !item.deployId) {
        return {
          service: item.service,
          status: 'trigger_failed',
          success: false,
          error: item.triggerError ?? `Failed to trigger deploy for ${item.service.name}`,
        };
      }
      return pollDeploy(config, item.service, item.deployId, item.initialStatus ?? 'created');
    })
  );

  return results;
}

export async function main(
  argv: string[] = process.argv.slice(2),
  env: Record<string, string | undefined> = process.env
): Promise<number> {
  let config: DeployConfig;
  try {
    config = parseConfig(argv, env);
  } catch (error) {
    console.error(`[deploy] Configuration error: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  const results = await deployAllServices(config);
  const failures = results.filter((result) => !result.success);

  console.info('\n=== Render Deployment Summary ===');
  for (const result of results) {
    const marker = result.success ? 'PASS' : 'FAIL';
    const deployRef = result.deployId ? ` (${result.deployId})` : '';
    console.info(`[${marker}] ${result.service.name}${deployRef}: ${result.status}`);
  }

  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(`\n--- Failure: ${failure.service.name} (${failure.service.serviceId}) ---`);
      if (failure.error) {
        console.error(failure.error);
      }
      if (failure.logs && failure.logs.length > 0) {
        console.error('Render build logs:');
        for (const line of failure.logs) {
          console.error(`  ${sanitizeSecret(line, config.apiKey)}`);
        }
      }
    }
    return 1;
  }

  console.info(`\nAll ${results.length} Render ${config.environment} service(s) are live.`);
  return 0;
}

if (import.meta.main) {
  const exitCode = await main();
  process.exit(exitCode);
}
