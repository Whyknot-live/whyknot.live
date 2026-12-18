import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getApiBaseUrl, resolveApiBaseUrl } from './api-base';

type MutableEnv = Record<string, string | undefined>;

function withApiEnv(
    envValue: string | undefined,
    mockWindow: { location: { hostname: string; origin: string } } | undefined,
    fn: () => void,
): void {
    const env = import.meta.env as unknown as MutableEnv;
    const hadEnv = Object.prototype.hasOwnProperty.call(env, 'PUBLIC_API_BASE_URL');
    const prevEnv = env.PUBLIC_API_BASE_URL;
    const globalRef = globalThis as unknown as { window?: unknown };
    const hadWindow = Object.prototype.hasOwnProperty.call(globalRef, 'window');
    const prevWindow = globalRef.window;

    if (envValue === undefined) {
        delete env.PUBLIC_API_BASE_URL;
    } else {
        env.PUBLIC_API_BASE_URL = envValue;
    }

    if (mockWindow === undefined) {
        delete globalRef.window;
    } else {
        globalRef.window = mockWindow;
    }

    try {
        fn();
    } finally {
        if (hadEnv) {
            env.PUBLIC_API_BASE_URL = prevEnv;
        } else {
            delete env.PUBLIC_API_BASE_URL;
        }
        if (hadWindow) {
            globalRef.window = prevWindow;
        } else {
            delete globalRef.window;
        }
    }
}

describe('resolveApiBaseUrl / getApiBaseUrl', () => {
    it('exports getApiBaseUrl as an alias of resolveApiBaseUrl', () => {
        assert.equal(getApiBaseUrl, resolveApiBaseUrl);
    });

    it('uses PUBLIC_API_BASE_URL and trims whitespace and trailing slashes', () => {
        withApiEnv('  https://api.whyknot.live///  ', undefined, () => {
            assert.equal(resolveApiBaseUrl(), 'https://api.whyknot.live');
            assert.equal(getApiBaseUrl(), 'https://api.whyknot.live');
        });
    });

    it('falls back to http://localhost:10000 when browser hostname is localhost or 127.0.0.1', () => {
        withApiEnv(undefined, { location: { hostname: 'localhost', origin: 'http://localhost:4321' } }, () => {
            assert.equal(resolveApiBaseUrl(), 'http://localhost:10000');
            assert.equal(getApiBaseUrl(), 'http://localhost:10000');
        });

        withApiEnv('   ', { location: { hostname: '127.0.0.1', origin: 'http://127.0.0.1:4321' } }, () => {
            assert.equal(resolveApiBaseUrl(), 'http://localhost:10000');
            assert.equal(getApiBaseUrl(), 'http://localhost:10000');
        });
    });

    it('falls back to window.location.origin for non-local browser hostnames', () => {
        withApiEnv(
            undefined,
            { location: { hostname: 'staging.whyknot.live', origin: 'https://staging.whyknot.live' } },
            () => {
                assert.equal(resolveApiBaseUrl(), 'https://staging.whyknot.live');
                assert.equal(getApiBaseUrl(), 'https://staging.whyknot.live');
            },
        );
    });

    it('falls back to https://www.whyknot.live in SSR when window is undefined and env is unset', () => {
        withApiEnv(undefined, undefined, () => {
            assert.equal(resolveApiBaseUrl(), 'https://www.whyknot.live');
            assert.equal(getApiBaseUrl(), 'https://www.whyknot.live');
        });
    });
});
