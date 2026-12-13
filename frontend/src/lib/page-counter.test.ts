import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert';
import { createPageCounter } from './page-counter';

type Listener = () => void;
const globals = globalThis as unknown as { window?: unknown; document?: unknown };

function install(pathname: string, visibility: 'visible' | 'hidden') {
    const listeners: Listener[] = [];
    globals.window = {
        location: { pathname, hostname: 'localhost', origin: 'http://localhost:10000' },
    };
    globals.document = {
        visibilityState: visibility,
        addEventListener: (_event: string, listener: Listener) => {
            listeners.push(listener);
        },
    };
    return listeners;
}

function recorder() {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl = async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return { ok: true };
    };
    return { calls, fetchImpl };
}

afterEach(() => {
    delete globals.window;
    delete globals.document;
});

describe('page counter', () => {
    it('sends one path to our own API and nothing else', async () => {
        install('/launches/acme', 'visible');
        const { calls, fetchImpl } = recorder();
        createPageCounter(fetchImpl).init();

        assert.strictEqual(calls.length, 1);
        assert.match(calls[0].url, /\/api\/views$/);
        assert.deepStrictEqual(JSON.parse(String(calls[0].init.body)), { path: '/launches/acme' });
        assert.strictEqual(calls[0].init.method, 'POST');
        assert.strictEqual(calls[0].init.keepalive, true);
    });

    it('counts one view per page, not one per call', async () => {
        install('/pricing', 'visible');
        const { calls, fetchImpl } = recorder();
        const counter = createPageCounter(fetchImpl);
        counter.init();
        counter.init();
        assert.strictEqual(calls.length, 1);
    });

    it('counts a return to a different page again', async () => {
        install('/sites', 'visible');
        const { calls, fetchImpl } = recorder();
        createPageCounter(fetchImpl).init();

        globals.window = { location: { pathname: '/makers', hostname: 'localhost', origin: 'http://localhost:10000' } };
        createPageCounter(fetchImpl).init();
        assert.strictEqual(calls.length, 2);
        assert.deepStrictEqual(JSON.parse(String(calls[1].init.body)), { path: '/makers' });
    });

    it('does not count a page that was never shown, and counts it when it is', async () => {
        const listeners = install('/blog', 'hidden');
        const { calls, fetchImpl } = recorder();
        createPageCounter(fetchImpl).init();
        assert.strictEqual(calls.length, 0, 'a hidden page is not a view');

        (globals.document as { visibilityState: string }).visibilityState = 'visible';
        for (const listener of listeners) listener();
        assert.strictEqual(calls.length, 1);
        assert.deepStrictEqual(JSON.parse(String(calls[0].init.body)), { path: '/blog' });
    });

    it('never lets a failed count break the page', () => {
        install('/sites', 'visible');
        const failing = async () => {
            throw new Error('network down');
        };
        assert.doesNotThrow(() => createPageCounter(failing).init());
    });
});
