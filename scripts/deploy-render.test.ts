import { afterEach, describe, expect, test } from 'bun:test';
import { deployAllServices, main, parseConfig, sanitizeSecret } from './deploy-render';

interface RecordedRequest {
  method: string;
  pathname: string;
  searchParams: Record<string, string>;
  authorization: string | null;
  body: unknown;
}

let activeServer: ReturnType<typeof Bun.serve> | null = null;

afterEach(() => {
  if (activeServer) {
    activeServer.stop(true);
    activeServer = null;
  }
});

describe('deploy-render configuration', () => {
  test('fails explicitly when staging service IDs are unset', () => {
    expect(() =>
      parseConfig(['--env', 'staging'], {
        RENDER_API_KEY: 'rnd_test_key',
      })
    ).toThrow(/RENDER_STAGING_SERVICE_ID_PUBLIC/);
  });

  test('fails explicitly when production env vars are missing', () => {
    expect(() => parseConfig(['--env', 'production'], {})).toThrow(/RENDER_API_KEY/);
  });

  test('parses production configuration with all three services and CIRCLE_SHA1', () => {
    const config = parseConfig(['--env=production'], {
      RENDER_API_KEY: 'rnd_secret_123',
      RENDER_OWNER_ID: 'tea-owner-123',
      RENDER_SERVICE_ID_PUBLIC: 'srv-public',
      RENDER_SERVICE_ID_ADMIN: 'srv-admin',
      RENDER_SERVICE_ID_BACKEND: 'srv-backend',
      CIRCLE_SHA1: 'abc123def456',
    });

    expect(config.environment).toBe('production');
    expect(config.commitId).toBe('abc123def456');
    expect(config.ownerId).toBe('tea-owner-123');
    expect(config.services.map((s) => s.serviceId)).toEqual([
      'srv-public',
      'srv-admin',
      'srv-backend',
    ]);
  });

  test('redacts API key from strings', () => {
    expect(sanitizeSecret('Bearer rnd_super_secret failed', 'rnd_super_secret')).toBe(
      'Bearer [REDACTED] failed'
    );
  });
});

describe('deploy-render API flow', () => {
  test('triggers all three services with commitId and polls until live', async () => {
    const requests: RecordedRequest[] = [];
    const pollCounts = new Map<string, number>();

    activeServer = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url);
        const rawBody = req.method === 'POST' ? await req.text() : '';
        requests.push({
          method: req.method,
          pathname: url.pathname,
          searchParams: Object.fromEntries(url.searchParams.entries()),
          authorization: req.headers.get('authorization'),
          body: rawBody ? JSON.parse(rawBody) : null,
        });

        const triggerMatch = url.pathname.match(/^\/v1\/services\/([^/]+)\/deploys$/);
        if (req.method === 'POST' && triggerMatch) {
          const serviceId = triggerMatch[1];
          return Response.json({ id: `dep-${serviceId}`, status: 'created' }, { status: 201 });
        }

        const pollMatch = url.pathname.match(/^\/v1\/services\/([^/]+)\/deploys\/([^/]+)$/);
        if (req.method === 'GET' && pollMatch) {
          const deployId = pollMatch[2];
          const count = (pollCounts.get(deployId) ?? 0) + 1;
          pollCounts.set(deployId, count);
          const status = count === 1 ? 'build_in_progress' : 'live';
          return Response.json({ id: deployId, status });
        }

        return new Response('Not Found', { status: 404 });
      },
    });

    const exitCode = await main(['--env', 'production'], {
      RENDER_API_KEY: 'rnd_test_secret',
      RENDER_OWNER_ID: 'tea-owner',
      RENDER_SERVICE_ID_PUBLIC: 'srv-public',
      RENDER_SERVICE_ID_ADMIN: 'srv-admin',
      RENDER_SERVICE_ID_BACKEND: 'srv-backend',
      CIRCLE_SHA1: 'deadbeef1234',
      RENDER_API_BASE_URL: `http://127.0.0.1:${activeServer.port}`,
      RENDER_POLL_INTERVAL_MS: '10',
      RENDER_DEPLOY_TIMEOUT_MS: '5000',
    });

    expect(exitCode).toBe(0);

    const postRequests = requests.filter((r) => r.method === 'POST');
    expect(postRequests).toHaveLength(3);
    for (const req of postRequests) {
      expect(req.authorization).toBe('Bearer rnd_test_secret');
      expect(req.body).toEqual({
        clearCache: 'do_not_clear',
        commitId: 'deadbeef1234',
      });
    }
  });

  test('fetches Render build logs and exits non-zero when a deploy fails', async () => {
    let logsQuery: Record<string, string> | null = null;

    activeServer = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);

        const triggerMatch = url.pathname.match(/^\/v1\/services\/([^/]+)\/deploys$/);
        if (req.method === 'POST' && triggerMatch) {
          const serviceId = triggerMatch[1];
          return Response.json({ id: `dep-${serviceId}`, status: 'created' }, { status: 201 });
        }

        const pollMatch = url.pathname.match(/^\/v1\/services\/([^/]+)\/deploys\/([^/]+)$/);
        if (req.method === 'GET' && pollMatch) {
          const serviceId = pollMatch[1];
          const deployId = pollMatch[2];
          if (serviceId === 'srv-backend') {
            return Response.json({ id: deployId, status: 'build_failed' });
          }
          return Response.json({ id: deployId, status: 'live' });
        }

        if (req.method === 'GET' && url.pathname === '/v1/logs') {
          logsQuery = Object.fromEntries(url.searchParams.entries());
          return Response.json({
            logs: [
              { timestamp: '2026-10-21T10:00:00Z', message: 'error: bun build failed' },
            ],
          });
        }

        return new Response('Not Found', { status: 404 });
      },
    });

    const config = parseConfig(['--env', 'production'], {
      RENDER_API_KEY: 'rnd_test_secret',
      RENDER_OWNER_ID: 'tea-d3ti3b6uk2gs73d5ll80',
      RENDER_SERVICE_ID_PUBLIC: 'srv-public',
      RENDER_SERVICE_ID_ADMIN: 'srv-admin',
      RENDER_SERVICE_ID_BACKEND: 'srv-backend',
      RENDER_API_BASE_URL: `http://127.0.0.1:${activeServer.port}`,
      RENDER_POLL_INTERVAL_MS: '10',
      RENDER_DEPLOY_TIMEOUT_MS: '5000',
    });

    const results = await deployAllServices(config);
    const backendResult = results.find((r) => r.service.serviceId === 'srv-backend');

    expect(backendResult?.success).toBe(false);
    expect(backendResult?.status).toBe('build_failed');
    expect(backendResult?.logs).toEqual(['[2026-10-21T10:00:00Z] error: bun build failed']);
    expect(logsQuery).toEqual({
      ownerId: 'tea-d3ti3b6uk2gs73d5ll80',
      type: 'build',
      resource: 'srv-backend',
      limit: '100',
    });
  });

  test('times out cleanly when deploy never reaches live', async () => {
    activeServer = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        const triggerMatch = url.pathname.match(/^\/v1\/services\/([^/]+)\/deploys$/);
        if (req.method === 'POST' && triggerMatch) {
          return Response.json({ id: `dep-${triggerMatch[1]}`, status: 'build_in_progress' });
        }
        if (req.method === 'GET' && url.pathname.includes('/deploys/')) {
          return Response.json({ id: 'dep-any', status: 'build_in_progress' });
        }
        if (req.method === 'GET' && url.pathname === '/v1/logs') {
          return Response.json({ logs: [] });
        }
        return new Response('Not Found', { status: 404 });
      },
    });

    const exitCode = await main(['--env', 'production'], {
      RENDER_API_KEY: 'rnd_test_secret',
      RENDER_OWNER_ID: 'tea-owner',
      RENDER_SERVICE_ID_PUBLIC: 'srv-public',
      RENDER_SERVICE_ID_ADMIN: 'srv-admin',
      RENDER_SERVICE_ID_BACKEND: 'srv-backend',
      RENDER_API_BASE_URL: `http://127.0.0.1:${activeServer.port}`,
      RENDER_POLL_INTERVAL_MS: '15',
      RENDER_DEPLOY_TIMEOUT_MS: '60',
    });

    expect(exitCode).toBe(1);
  });
});
