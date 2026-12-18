import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsonResponse, mountAdminPage } from './test-helpers/astro-harness';

describe('AdminLayout.astro behavioral tests', () => {
    it('resolves theme from localStorage when valid and falls back to matchMedia otherwise', async () => {
        const savedDark = await mountAdminPage({
            localStorage: { theme: 'dark' },
            prefersDark: false,
        });
        assert.equal(savedDark.document.documentElement.getAttribute('data-theme'), 'dark');
        await savedDark.cleanup();

        const savedLight = await mountAdminPage({
            localStorage: { theme: 'light' },
            prefersDark: true,
        });
        assert.equal(savedLight.document.documentElement.getAttribute('data-theme'), 'light');
        await savedLight.cleanup();

        const systemDark = await mountAdminPage({ prefersDark: true });
        assert.equal(systemDark.document.documentElement.getAttribute('data-theme'), 'dark');
        await systemDark.cleanup();

        const invalidSaved = await mountAdminPage({
            localStorage: { theme: 'sepia' },
            prefersDark: false,
        });
        assert.equal(invalidSaved.document.documentElement.getAttribute('data-theme'), 'light');
        await invalidSaved.cleanup();
    });

    it('resolves API base URL for localhost, loopback, and production origins', async () => {
        for (const origin of ['http://localhost:4322', 'http://127.0.0.1:4322', 'http://[::1]:4322']) {
            const env = await mountAdminPage({ origin });
            assert.equal(env.adminAPI.baseURL, 'http://localhost:9000/api');
            await env.cleanup();
        }

        const prod = await mountAdminPage({ origin: 'https://admin.whyknot.live' });
        assert.equal(prod.adminAPI.baseURL, 'https://api.whyknot.live/api');
        await prod.cleanup();
    });

    it('verifies authentication via GET /admin/check with credentials include', async () => {
        const authed = await mountAdminPage({
            fetch: () => jsonResponse({ authenticated: true }),
        });
        assert.equal(await authed.adminAPI.isAuthenticated(), true);
        assert.equal(authed.requests.length, 1);
        assert.equal(authed.requests[0].url, 'http://localhost:9000/api/admin/check');
        assert.equal(authed.requests[0].method, 'GET');
        assert.equal(authed.requests[0].credentials, 'include');
        await authed.cleanup();

        const unauthed = await mountAdminPage({
            fetch: () => jsonResponse({ authenticated: false }),
        });
        assert.equal(await unauthed.adminAPI.isAuthenticated(), false);
        await unauthed.cleanup();

        const nonOk = await mountAdminPage({
            fetch: () => jsonResponse({ error: 'nope' }, 500),
        });
        assert.equal(await nonOk.adminAPI.isAuthenticated(), false);
        await nonOk.cleanup();

        const networkErr = await mountAdminPage({
            fetch: () => Promise.reject(new Error('offline')),
        });
        assert.equal(await networkErr.adminAPI.isAuthenticated(), false);
        await networkErr.cleanup();
    });

    it('sends cookie credentials and JSON headers in adminAPI.fetch and redirects to / on 401', async () => {
        const env = await mountAdminPage({
            origin: 'https://admin.whyknot.live',
            pathname: '/dashboard',
            fetch: (url) => {
                if (url.endsWith('/admin/stats')) {
                    return jsonResponse({ ok: true });
                }
                return jsonResponse({ error: 'unauthorized' }, 401);
            },
        });

        const okRes = await env.adminAPI.fetch('/admin/stats', {
            method: 'POST',
            headers: { 'X-Custom': '1' },
            body: JSON.stringify({ ping: true }),
        });
        assert.equal(okRes.status, 200);
        assert.equal(env.requests[0].url, 'https://api.whyknot.live/api/admin/stats');
        assert.equal(env.requests[0].credentials, 'include');
        assert.equal(env.requests[0].headers['content-type'], 'application/json');
        assert.equal(env.requests[0].headers['x-custom'], '1');

        await assert.rejects(() => env.adminAPI.fetch('/admin/secret'), /Unauthorized/);
        assert.deepEqual(env.navigations, ['/']);
        await env.cleanup();
    });

    it('posts to /admin/logout and redirects to / even if the request rejects', async () => {
        const okEnv = await mountAdminPage({
            pathname: '/dashboard',
            fetch: () => jsonResponse({ ok: true }),
        });
        await okEnv.adminAPI.logout();
        assert.equal(okEnv.requests[0].url, 'http://localhost:9000/api/admin/logout');
        assert.equal(okEnv.requests[0].method, 'POST');
        assert.equal(okEnv.requests[0].credentials, 'include');
        assert.deepEqual(okEnv.navigations, ['/']);
        await okEnv.cleanup();

        const failEnv = await mountAdminPage({
            pathname: '/dashboard',
            fetch: () => Promise.reject(new Error('network_down')),
        });
        await failEnv.adminAPI.logout();
        assert.deepEqual(failEnv.navigations, ['/']);
        await failEnv.cleanup();
    });

    it('keeps nav hidden on login routes and shows it with aria-current on section routes', async () => {
        for (const loginPath of ['/', '/index.html']) {
            const env = await mountAdminPage({ pathname: loginPath });
            const nav = env.document.getElementById('adminNav') as unknown as { hidden: boolean };
            assert.equal(nav.hidden, true, `nav should stay hidden on ${loginPath}`);
            await env.cleanup();
        }

        for (const [pathname, expectedHref] of [
            ['/dashboard', '/dashboard'],
            ['/claims.html', '/claims'],
            ['/mail/', '/mail'],
        ] as const) {
            const env = await mountAdminPage({ pathname });
            const nav = env.document.getElementById('adminNav') as unknown as {
                hidden: boolean;
                querySelectorAll(s: string): ArrayLike<{ getAttribute(name: string): string | null }>;
            };
            assert.equal(nav.hidden, false, `nav should be visible on ${pathname}`);
            const currentLinks = Array.from(nav.querySelectorAll('a[aria-current="page"]'));
            assert.equal(currentLinks.length, 1);
            assert.equal(currentLinks[0].getAttribute('href'), expectedHref);
            await env.cleanup();
        }
    });
});
