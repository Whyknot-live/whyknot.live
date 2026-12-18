import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    cacheDelete,
    cacheExists,
    cacheGet,
    cacheSet,
    checkRedisHealth,
    connectRedis,
    disconnectRedis,
    getRedisClient,
    rateLimitCheck,
    resetRedisStateForTests,
    sessionDelete,
    sessionGet,
    sessionSet,
    setRedisClientFactoryForTests,
    type RedisClientFactory,
} from '../utils/redis';

type PinnedRedisClient = ReturnType<typeof getRedisClient>;
type RedisClientOptions = Parameters<RedisClientFactory>[0];

interface FakeRedisClient {
    isOpen: boolean;
    listeners: Map<string, Array<(...args: unknown[]) => void>>;
    store: Map<string, string>;
    setExCalls: Array<{ key: string; ttl: number; value: string }>;
    delCalls: string[];
    expireCalls: Array<{ key: string; ttl: number }>;
    multiIncrKeys: string[];
    multiTtlKeys: string[];
    multiExecResult: [number, number];
    connectCalls: number;
    quitCalls: number;
    pingCalls: number;
    onConnect?: () => Promise<void>;
    onPing?: () => Promise<string>;
    on: (event: string, listener: (...args: unknown[]) => void) => FakeRedisClient;
    connect: () => Promise<FakeRedisClient>;
    quit: () => Promise<void>;
    multi: () => {
        incr: (key: string) => unknown;
        ttl: (key: string) => unknown;
        exec: () => Promise<[number, number]>;
    };
    expire: (key: string, ttl: number) => Promise<number>;
    setEx: (key: string, ttl: number, value: string) => Promise<string>;
    get: (key: string) => Promise<string | null>;
    del: (key: string) => Promise<number>;
    exists: (key: string) => Promise<number>;
    ping: () => Promise<string>;
}

function createFakeRedisClient(
    overrides: {
        onConnect?: () => Promise<void>;
        onPing?: () => Promise<string>;
        multiExecResult?: [number, number];
    } = {},
): FakeRedisClient {
    const client: FakeRedisClient = {
        isOpen: false,
        listeners: new Map(),
        store: new Map(),
        setExCalls: [],
        delCalls: [],
        expireCalls: [],
        multiIncrKeys: [],
        multiTtlKeys: [],
        multiExecResult: overrides.multiExecResult ?? [1, -1],
        connectCalls: 0,
        quitCalls: 0,
        pingCalls: 0,
        onConnect: overrides.onConnect,
        onPing: overrides.onPing,
        on(event, listener) {
            const list = client.listeners.get(event) ?? [];
            list.push(listener);
            client.listeners.set(event, list);
            return client;
        },
        async connect() {
            client.connectCalls++;
            if (client.onConnect) {
                await client.onConnect();
            }
            client.isOpen = true;
            return client;
        },
        async quit() {
            client.quitCalls++;
            client.isOpen = false;
        },
        multi() {
            const pipeline = {
                incr(key: string) {
                    client.multiIncrKeys.push(key);
                    return pipeline;
                },
                ttl(key: string) {
                    client.multiTtlKeys.push(key);
                    return pipeline;
                },
                async exec() {
                    return client.multiExecResult;
                },
            };
            return pipeline;
        },
        async expire(key, ttl) {
            client.expireCalls.push({ key, ttl });
            return 1;
        },
        async setEx(key, ttl, value) {
            client.setExCalls.push({ key, ttl, value });
            client.store.set(key, value);
            return 'OK';
        },
        async get(key) {
            return client.store.get(key) ?? null;
        },
        async del(key) {
            client.delCalls.push(key);
            return client.store.delete(key) ? 1 : 0;
        },
        async exists(key) {
            return client.store.has(key) ? 1 : 0;
        },
        async ping() {
            client.pingCalls++;
            if (client.onPing) {
                return await client.onPing();
            }
            return 'PONG';
        },
    };
    return client;
}

function asPinnedClient(fake: FakeRedisClient): PinnedRedisClient {
    return fake as unknown as PinnedRedisClient;
}

let originalRedisUrl: string | undefined;

beforeEach(() => {
    originalRedisUrl = process.env.REDIS_URL;
    delete process.env.REDIS_URL;
    resetRedisStateForTests();
});

afterEach(() => {
    resetRedisStateForTests();
    if (originalRedisUrl === undefined) {
        delete process.env.REDIS_URL;
    } else {
        process.env.REDIS_URL = originalRedisUrl;
    }
});

describe('redis utility', () => {
    describe('connectRedis', () => {
        it('throws when REDIS_URL is missing and resets isConnecting for retries', async () => {
            await assert.rejects(() => connectRedis(), { message: 'REDIS_URL environment variable is required' });

            const fake = createFakeRedisClient();
            setRedisClientFactoryForTests(() => asPinnedClient(fake));
            const client = await connectRedis('redis://127.0.0.1:6379');
            assert.equal(client, asPinnedClient(fake));
        });

        it('pins RESP: 2, configures reconnectStrategy backoff and 5-retry cap, and registers listeners', async () => {
            const fake = createFakeRedisClient();
            let capturedOptions: RedisClientOptions | undefined;

            setRedisClientFactoryForTests((options) => {
                capturedOptions = options;
                return asPinnedClient(fake);
            });

            process.env.REDIS_URL = 'redis://env-host:6379';
            const client = await connectRedis();
            assert.equal(client, asPinnedClient(fake));
            assert.equal(fake.connectCalls, 1);

            assert.ok(capturedOptions);
            assert.equal(capturedOptions.url, 'redis://env-host:6379');
            assert.equal(capturedOptions.RESP, 2);
            assert.equal(capturedOptions.socket?.connectTimeout, 5000);

            const strategy = capturedOptions.socket?.reconnectStrategy;
            assert.equal(typeof strategy, 'function');
            if (typeof strategy === 'function') {
                assert.equal(strategy(1, new Error('retry')), 200);
                assert.equal(strategy(2, new Error('retry')), 400);
                assert.equal(strategy(3, new Error('retry')), 600);
                assert.equal(strategy(5, new Error('retry')), 1000);
                const exceeded = strategy(6, new Error('retry'));
                assert.ok(exceeded instanceof Error);
                assert.equal(exceeded.message, 'Max reconnection attempts reached');
            }

            assert.equal(fake.listeners.has('error'), true);
            assert.equal(fake.listeners.has('connect'), true);
            assert.equal(fake.listeners.has('reconnecting'), true);
            assert.equal(fake.listeners.has('end'), true);

            // Invoking registered lifecycle listeners should not throw
            fake.listeners.get('error')?.forEach((fn) => fn(new Error('transient')));
            fake.listeners.get('connect')?.forEach((fn) => fn());
            fake.listeners.get('reconnecting')?.forEach((fn) => fn());
            fake.listeners.get('end')?.forEach((fn) => fn());
        });

        it('reuses existing open connection without invoking factory again', async () => {
            let factoryCalls = 0;
            const fake = createFakeRedisClient();
            setRedisClientFactoryForTests(() => {
                factoryCalls++;
                return asPinnedClient(fake);
            });

            const first = await connectRedis('redis://127.0.0.1:6379');
            const second = await connectRedis('redis://127.0.0.1:6379');

            assert.equal(first, second);
            assert.equal(factoryCalls, 1);
            assert.equal(fake.connectCalls, 1);
        });

        it('coalesces concurrent connectRedis calls while connection is in progress', async () => {
            let factoryCalls = 0;
            let releaseConnect: (() => void) | undefined;
            const connectGate = new Promise<void>((resolve) => {
                releaseConnect = resolve;
            });

            const fake = createFakeRedisClient({
                onConnect: async () => {
                    await connectGate;
                },
            });

            setRedisClientFactoryForTests(() => {
                factoryCalls++;
                return asPinnedClient(fake);
            });

            const p1 = connectRedis('redis://127.0.0.1:6379');
            const p2 = connectRedis('redis://127.0.0.1:6379');

            // Allow the second caller to enter the isConnecting wait loop, then finish connecting
            setTimeout(() => {
                releaseConnect?.();
            }, 25);

            const [c1, c2] = await Promise.all([p1, p2]);
            assert.equal(c1, asPinnedClient(fake));
            assert.equal(c2, asPinnedClient(fake));
            assert.equal(factoryCalls, 1);
            assert.equal(fake.connectCalls, 1);
        });
    });

    describe('getRedisClient and disconnectRedis', () => {
        it('throws when not connected and returns client when open', async () => {
            assert.throws(() => getRedisClient(), {
                message: 'Redis client is not connected. Call connectRedis() first.',
            });

            const fake = createFakeRedisClient();
            setRedisClientFactoryForTests(() => asPinnedClient(fake));
            await connectRedis('redis://127.0.0.1:6379');

            assert.equal(getRedisClient(), asPinnedClient(fake));

            fake.isOpen = false;
            assert.throws(() => getRedisClient(), {
                message: 'Redis client is not connected. Call connectRedis() first.',
            });
        });

        it('disconnects open client and no-ops when already disconnected', async () => {
            // No-op when never connected
            await disconnectRedis();

            const fake = createFakeRedisClient();
            setRedisClientFactoryForTests(() => asPinnedClient(fake));
            await connectRedis('redis://127.0.0.1:6379');

            await disconnectRedis();
            assert.equal(fake.quitCalls, 1);
            assert.equal(fake.isOpen, false);
            assert.throws(() => getRedisClient(), {
                message: 'Redis client is not connected. Call connectRedis() first.',
            });

            // Second disconnect is a no-op
            await disconnectRedis();
            assert.equal(fake.quitCalls, 1);
        });
    });

    describe('rateLimitCheck', () => {
        it('sets TTL when current === 1 and returns allowed with remaining count', async () => {
            const fake = createFakeRedisClient({ multiExecResult: [1, -1] });
            setRedisClientFactoryForTests(() => asPinnedClient(fake));
            await connectRedis('redis://127.0.0.1:6379');

            const before = Date.now();
            const result = await rateLimitCheck('ip:1.2.3.4', 5, 60);
            const after = Date.now();

            assert.deepEqual(fake.multiIncrKeys, ['rl:ip:1.2.3.4']);
            assert.deepEqual(fake.multiTtlKeys, ['rl:ip:1.2.3.4']);
            assert.deepEqual(fake.expireCalls, [{ key: 'rl:ip:1.2.3.4', ttl: 60 }]);
            assert.equal(result.allowed, true);
            assert.equal(result.remaining, 4);
            assert.ok(result.resetAt >= before + 60_000 && result.resetAt <= after + 60_000);
        });

        it('recovers missing TTL when ttl === -1 even if current > 1', async () => {
            const fake = createFakeRedisClient({ multiExecResult: [3, -1] });
            setRedisClientFactoryForTests(() => asPinnedClient(fake));
            await connectRedis('redis://127.0.0.1:6379');

            const result = await rateLimitCheck('ip:5.6.7.8', 5, 120);

            assert.deepEqual(fake.expireCalls, [{ key: 'rl:ip:5.6.7.8', ttl: 120 }]);
            assert.equal(result.allowed, true);
            assert.equal(result.remaining, 2);
        });

        it('skips expire when current > 1 and ttl > 0, and blocks when exceeding maxRequests', async () => {
            const fake = createFakeRedisClient({ multiExecResult: [11, 42] });
            setRedisClientFactoryForTests(() => asPinnedClient(fake));
            await connectRedis('redis://127.0.0.1:6379');

            const before = Date.now();
            const result = await rateLimitCheck('user:99', 10, 60);
            const after = Date.now();

            assert.deepEqual(fake.expireCalls, []);
            assert.equal(result.allowed, false);
            assert.equal(result.remaining, 0);
            assert.ok(result.resetAt >= before + 42_000 && result.resetAt <= after + 42_000);
        });
    });

    describe('cache helpers', () => {
        it('sets, gets, checks existence, and deletes values with c: prefix and default/custom TTL', async () => {
            const fake = createFakeRedisClient();
            setRedisClientFactoryForTests(() => asPinnedClient(fake));
            await connectRedis('redis://127.0.0.1:6379');

            assert.equal(await cacheGet('missing'), null);
            assert.equal(await cacheExists('missing'), false);

            await cacheSet('alpha', 'value-1');
            await cacheSet('beta', 'value-2', 45);

            assert.deepEqual(fake.setExCalls, [
                { key: 'c:alpha', ttl: 300, value: 'value-1' },
                { key: 'c:beta', ttl: 45, value: 'value-2' },
            ]);
            assert.equal(await cacheGet('alpha'), 'value-1');
            assert.equal(await cacheExists('alpha'), true);

            await cacheDelete('alpha');
            assert.deepEqual(fake.delCalls, ['c:alpha']);
            assert.equal(await cacheExists('alpha'), false);
            assert.equal(await cacheGet('alpha'), null);
        });
    });

    describe('session helpers', () => {
        it('stores, retrieves, deletes sessions and returns null on malformed JSON', async () => {
            const fake = createFakeRedisClient();
            setRedisClientFactoryForTests(() => asPinnedClient(fake));
            await connectRedis('redis://127.0.0.1:6379');

            assert.equal(await sessionGet('unknown'), null);

            await sessionSet('sess-1', { userId: 'u1', role: 'maker' });
            await sessionSet('sess-2', { userId: 'u2' }, 900);

            assert.deepEqual(fake.setExCalls, [
                { key: 's:sess-1', ttl: 3600, value: JSON.stringify({ userId: 'u1', role: 'maker' }) },
                { key: 's:sess-2', ttl: 900, value: JSON.stringify({ userId: 'u2' }) },
            ]);
            assert.deepEqual(await sessionGet('sess-1'), { userId: 'u1', role: 'maker' });

            // Malformed JSON should fall back to null instead of throwing
            fake.store.set('s:corrupt', '{not-valid-json');
            assert.equal(await sessionGet('corrupt'), null);

            await sessionDelete('sess-1');
            assert.deepEqual(fake.delCalls, ['s:sess-1']);
            assert.equal(await sessionGet('sess-1'), null);
        });
    });

    describe('checkRedisHealth', () => {
        it('returns false when disconnected or closed', async () => {
            assert.equal(await checkRedisHealth(), false);

            const fake = createFakeRedisClient();
            setRedisClientFactoryForTests(() => asPinnedClient(fake));
            await connectRedis('redis://127.0.0.1:6379');
            fake.isOpen = false;

            assert.equal(await checkRedisHealth(), false);
            assert.equal(fake.pingCalls, 0);
        });

        it('returns true when open and ping succeeds', async () => {
            const fake = createFakeRedisClient();
            setRedisClientFactoryForTests(() => asPinnedClient(fake));
            await connectRedis('redis://127.0.0.1:6379');

            assert.equal(await checkRedisHealth(), true);
            assert.equal(fake.pingCalls, 1);
        });

        it('returns false when ping throws', async () => {
            const fake = createFakeRedisClient({
                onPing: async () => {
                    throw new Error('ECONNRESET');
                },
            });
            setRedisClientFactoryForTests(() => asPinnedClient(fake));
            await connectRedis('redis://127.0.0.1:6379');

            assert.equal(await checkRedisHealth(), false);
            assert.equal(fake.pingCalls, 1);
        });
    });
});
