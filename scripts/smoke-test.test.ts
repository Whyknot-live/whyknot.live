import { afterEach, describe, expect, test } from 'bun:test';
import { main, parseSmokeConfig, runSmokeTests } from './smoke-test';

let activeServer: ReturnType<typeof Bun.serve> | null = null;

afterEach(() => {
  if (activeServer) {
    activeServer.stop(true);
    activeServer = null;
  }
});

describe('smoke-test', () => {
  test('passes when all five live endpoints match expected contracts', async () => {
    activeServer = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (req.method === 'GET' && url.pathname === '/health') {
          return Response.json({ ok: true, status: 'healthy' }, { status: 200 });
        }
        if (req.method === 'GET' && url.pathname === '/screener/') {
          return new Response('<html>Screener</html>', { status: 200 });
        }
        if (req.method === 'GET' && url.pathname === '/') {
          return new Response('<html>Admin</html>', { status: 200 });
        }
        if (req.method === 'GET' && url.pathname === '/api/payments/config') {
          return Response.json({ configured: false }, { status: 200 });
        }
        if (req.method === 'PATCH' && url.pathname === '/api/submissions/anything') {
          return Response.json({ error: 'unauthorized' }, { status: 401 });
        }
        return new Response('Not Found', { status: 404 });
      },
    });

    const base = `http://127.0.0.1:${activeServer.port}`;
    const exitCode = await main({
      SMOKE_API_BASE_URL: base,
      SMOKE_PUBLIC_BASE_URL: base,
      SMOKE_ADMIN_BASE_URL: base,
      SMOKE_MAX_ATTEMPTS: '3',
      SMOKE_RETRY_DELAY_MS: '10',
    });

    expect(exitCode).toBe(0);
  });

  test('retries transient 503 on /health and succeeds once healthy', async () => {
    let healthAttempts = 0;

    activeServer = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (req.method === 'GET' && url.pathname === '/health') {
          healthAttempts++;
          if (healthAttempts < 3) {
            return Response.json({ ok: false, status: 'degraded' }, { status: 503 });
          }
          return Response.json({ ok: true, status: 'healthy' }, { status: 200 });
        }
        if (req.method === 'GET' && url.pathname === '/screener/') {
          return new Response('ok', { status: 200 });
        }
        if (req.method === 'GET' && url.pathname === '/') {
          return new Response('ok', { status: 200 });
        }
        if (req.method === 'GET' && url.pathname === '/api/payments/config') {
          return Response.json({ configured: true }, { status: 200 });
        }
        if (req.method === 'PATCH' && url.pathname === '/api/submissions/anything') {
          return new Response('Unauthorized', { status: 401 });
        }
        return new Response('Not Found', { status: 404 });
      },
    });

    const base = `http://127.0.0.1:${activeServer.port}`;
    const config = parseSmokeConfig({
      SMOKE_API_BASE_URL: base,
      SMOKE_PUBLIC_BASE_URL: base,
      SMOKE_ADMIN_BASE_URL: base,
      SMOKE_MAX_ATTEMPTS: '4',
      SMOKE_RETRY_DELAY_MS: '10',
    });

    const results = await runSmokeTests(config);
    expect(results.every((r) => r.passed)).toBe(true);
    expect(results[0]?.attempts).toBe(3);
  });

  test('fails after bounded retries when /health stays 503 or auth returns 200', async () => {
    activeServer = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (req.method === 'GET' && url.pathname === '/health') {
          return Response.json({ ok: false, status: 'degraded' }, { status: 503 });
        }
        if (req.method === 'GET' && url.pathname === '/screener/') {
          return new Response('ok', { status: 200 });
        }
        if (req.method === 'GET' && url.pathname === '/') {
          return new Response('ok', { status: 200 });
        }
        if (req.method === 'GET' && url.pathname === '/api/payments/config') {
          return new Response('not-json', { status: 200 });
        }
        if (req.method === 'PATCH' && url.pathname === '/api/submissions/anything') {
          return Response.json({ updated: true }, { status: 200 });
        }
        return new Response('Not Found', { status: 404 });
      },
    });

    const base = `http://127.0.0.1:${activeServer.port}`;
    const config = parseSmokeConfig({
      SMOKE_API_BASE_URL: base,
      SMOKE_PUBLIC_BASE_URL: base,
      SMOKE_ADMIN_BASE_URL: base,
      SMOKE_MAX_ATTEMPTS: '2',
      SMOKE_RETRY_DELAY_MS: '10',
    });

    const results = await runSmokeTests(config);
    const failed = results.filter((r) => !r.passed);
    expect(failed).toHaveLength(3);
    expect(failed.every((r) => r.attempts === 2)).toBe(true);

    const exitCode = await main({
      SMOKE_API_BASE_URL: base,
      SMOKE_PUBLIC_BASE_URL: base,
      SMOKE_ADMIN_BASE_URL: base,
      SMOKE_MAX_ATTEMPTS: '2',
      SMOKE_RETRY_DELAY_MS: '10',
    });
    expect(exitCode).toBe(1);
  });
});
