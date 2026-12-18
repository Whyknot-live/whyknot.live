import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsonResponse, mountAdminPage } from './test-helpers/astro-harness';

describe('index.astro login behavioral tests', () => {
    it('redirects immediately to /dashboard when already authenticated', async () => {
        const env = await mountAdminPage({
            page: 'index',
            pathname: '/',
            fetch: (url) => {
                if (url.endsWith('/admin/check')) return jsonResponse({ authenticated: true });
                return jsonResponse({ ok: true });
            },
        });
        await env.flush();

        assert.deepEqual(env.navigations, ['/dashboard']);
        await env.cleanup();
    });

    it('validates empty password without calling /admin/login', async () => {
        const env = await mountAdminPage({
            page: 'index',
            pathname: '/',
            fetch: () => jsonResponse({ authenticated: false }),
        });
        await env.flush();

        const form = env.byId('loginForm');
        const errorDiv = env.byId('error');
        env.dispatch(form, 'submit');
        await env.flush();

        assert.equal(errorDiv.textContent, 'Please enter a password');
        assert.equal(errorDiv.style.display, 'block');
        assert.equal(env.requests.filter((r) => r.url.endsWith('/admin/login')).length, 0);
        await env.cleanup();
    });

    it('shows loading state while POST /admin/login is pending and redirects on success', async () => {
        let resolveLogin!: (res: Response) => void;
        const loginPromise = new Promise<Response>((resolve) => {
            resolveLogin = resolve;
        });

        const env = await mountAdminPage({
            page: 'index',
            pathname: '/',
            fetch: (url) => {
                if (url.endsWith('/admin/check')) return jsonResponse({ authenticated: false });
                if (url.endsWith('/admin/login')) return loginPromise;
                return jsonResponse({ ok: true });
            },
        });
        await env.flush();

        const passwordInput = env.byId('password') as unknown as { value: string };
        const submitBtn = env.byId('submitBtn') as unknown as {
            disabled: boolean;
            querySelector(s: string): { style: { display: string } };
        };
        const btnText = submitBtn.querySelector('.btn-text');
        const btnLoader = submitBtn.querySelector('.btn-loader');
        const form = env.byId('loginForm');

        passwordInput.value = 'super-secret';
        env.dispatch(form, 'submit');
        await env.flush(1);

        assert.equal(submitBtn.disabled, true);
        assert.equal(btnText.style.display, 'none');
        assert.equal(btnLoader.style.display, 'inline-flex');

        resolveLogin(jsonResponse({ ok: true }));
        await env.flush();

        const loginReq = env.requests.find((r) => r.url.endsWith('/admin/login'));
        assert.ok(loginReq, 'expected POST /admin/login request');
        assert.equal(loginReq.method, 'POST');
        assert.equal(loginReq.credentials, 'include');
        assert.deepEqual(loginReq.json, { password: 'super-secret' });
        assert.deepEqual(env.navigations, ['/dashboard']);
        await env.cleanup();
    });

    it('shows invalid_credentials and generic error messages and resets form state', async () => {
        let serverError = 'invalid_credentials';
        const env = await mountAdminPage({
            page: 'index',
            pathname: '/',
            fetch: (url) => {
                if (url.endsWith('/admin/check')) return jsonResponse({ authenticated: false });
                if (url.endsWith('/admin/login')) return jsonResponse({ error: serverError }, 401);
                return jsonResponse({ ok: true });
            },
        });
        await env.flush();

        const passwordInput = env.byId('password') as unknown as { value: string };
        const submitBtn = env.byId('submitBtn') as unknown as { disabled: boolean };
        const errorDiv = env.byId('error');
        const form = env.byId('loginForm');

        passwordInput.value = 'wrong';
        env.dispatch(form, 'submit');
        await env.flush();

        assert.equal(errorDiv.textContent, 'Invalid password. Please try again.');
        assert.equal(errorDiv.style.display, 'block');
        assert.equal(submitBtn.disabled, false);
        assert.equal(passwordInput.value, '');

        serverError = 'internal_error';
        passwordInput.value = 'another';
        env.dispatch(form, 'submit');
        await env.flush();

        assert.equal(errorDiv.textContent, 'Login failed. Please try again.');
        assert.equal(submitBtn.disabled, false);
        assert.equal(passwordInput.value, '');
        assert.deepEqual(env.navigations, []);
        await env.cleanup();
    });
});
