import { afterEach, describe, it } from 'node:test'
import assert from 'node:assert'
import type { MongoClient, MongoClientOptions } from 'mongodb'
import {
    DEFAULT_MONGO_MAX_IDLE_TIME_MS,
    DEFAULT_MONGO_MAX_POOL_SIZE,
    checkMongoHealth,
    closeMongo,
    connectMongo,
    getDb,
    resolveMongoPoolOptions,
    setMongoClientFactoryForTests,
} from '../utils/mongo'
import { validateEnv } from '../utils/env'

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

interface FakeMongoConfig {
    connectDelayMs?: number
    pingDelayMs?: number
    indexDelayMs?: number
    failConnectOnce?: boolean
    failPingOnce?: boolean
    failPaidOnlyIndex?: boolean
    failCollectionIndex?: string
    hasLegacySlotOrdersIndex?: boolean
}

function createFakeMongoHarness(config: FakeMongoConfig = {}) {
    let clientCount = 0
    let closeCount = 0
    let activeIndexOps = 0
    let maxConcurrentIndexOps = 0
    let totalIndexOps = 0
    const capturedOptions: MongoClientOptions[] = []
    const slotOrdersEvents: string[] = []
    const indexedCollections = new Set<string>()
    let failedConnectYet = false
    let failedPingYet = false

    const factory = (_uri: string, options: MongoClientOptions): MongoClient => {
        clientCount++
        capturedOptions.push(options)

        const fakeDb = {
            admin: () => ({
                ping: async () => {
                    if (config.pingDelayMs) await sleep(config.pingDelayMs)
                    if (config.failPingOnce && !failedPingYet) {
                        failedPingYet = true
                        throw new Error('transient ping failure')
                    }
                    return { ok: 1 }
                },
            }),
            collection: (collectionName: string) => ({
                createIndex: async (
                    _spec: Record<string, unknown>,
                    indexOpts?: { name?: string }
                ) => {
                    totalIndexOps++
                    activeIndexOps++
                    if (activeIndexOps > maxConcurrentIndexOps) {
                        maxConcurrentIndexOps = activeIndexOps
                    }
                    try {
                        if (config.indexDelayMs) await sleep(config.indexDelayMs)
                        if (
                            collectionName === 'slot_orders' &&
                            indexOpts?.name === 'slot_orders_slot_date_paid'
                        ) {
                            slotOrdersEvents.push('create:slot_orders_slot_date_paid')
                            if (config.failPaidOnlyIndex) {
                                throw new Error('duplicate paid rows')
                            }
                        }
                        if (config.failCollectionIndex === collectionName) {
                            throw new Error(`index failure on ${collectionName}`)
                        }
                        indexedCollections.add(collectionName)
                        return indexOpts?.name ?? `${collectionName}_idx`
                    } finally {
                        activeIndexOps--
                    }
                },
                indexes: async () => {
                    if (collectionName === 'slot_orders') {
                        slotOrdersEvents.push('indexes')
                    }
                    const list = [{ name: '_id_' }]
                    if (config.hasLegacySlotOrdersIndex !== false) {
                        list.push({ name: 'slot_orders_slot_1_date_1' })
                    }
                    return list
                },
                dropIndex: async (indexName: string) => {
                    if (collectionName === 'slot_orders') {
                        slotOrdersEvents.push(`drop:${indexName}`)
                    }
                    return { ok: 1 }
                },
            }),
        }

        const fakeClient = {
            connect: async () => {
                if (config.connectDelayMs) await sleep(config.connectDelayMs)
                if (config.failConnectOnce && !failedConnectYet) {
                    failedConnectYet = true
                    throw new Error('transient connect failure')
                }
                return fakeClient
            },
            close: async () => {
                closeCount++
            },
            db: (_dbName: string) => fakeDb,
        }

        return fakeClient as unknown as MongoClient
    }

    return {
        factory,
        get clientCount() {
            return clientCount
        },
        get closeCount() {
            return closeCount
        },
        get maxConcurrentIndexOps() {
            return maxConcurrentIndexOps
        },
        get totalIndexOps() {
            return totalIndexOps
        },
        capturedOptions,
        slotOrdersEvents,
        indexedCollections,
    }
}

const VALID_BCRYPT_HASH = `$2b$12$${'a'.repeat(53)}`
const VALID_JWT_SECRET = 'a'.repeat(32)

function withSavedEnv<T>(
    overrides: Record<string, string | undefined>,
    fn: () => T | Promise<T>
): Promise<T> {
    const keys = Object.keys(overrides)
    const saved = new Map<string, string | undefined>()
    for (const key of keys) {
        saved.set(key, process.env[key])
        const value = overrides[key]
        if (value === undefined) {
            delete process.env[key]
        } else {
            process.env[key] = value
        }
    }
    return Promise.resolve()
        .then(fn)
        .finally(() => {
            for (const [key, value] of saved.entries()) {
                if (value === undefined) {
                    delete process.env[key]
                } else {
                    process.env[key] = value
                }
            }
        })
}

afterEach(async () => {
    await closeMongo()
    setMongoClientFactoryForTests(null)
})

describe('connectMongo single-flight guard', () => {
    it('deduplicates 10 concurrent cold-start calls into one MongoClient and shared result', async () => {
        const harness = createFakeMongoHarness({
            connectDelayMs: 15,
            pingDelayMs: 5,
            indexDelayMs: 5,
        })
        setMongoClientFactoryForTests(harness.factory)

        const results = await Promise.all(
            Array.from({ length: 10 }, () =>
                connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test')
            )
        )

        assert.strictEqual(harness.clientCount, 1, 'exactly one MongoClient should be constructed')
        for (const result of results) {
            assert.strictEqual(
                result,
                results[0],
                'all concurrent callers should resolve to the same { client, db } object'
            )
        }
        assert.strictEqual(getDb(), results[0].db)
        assert.strictEqual(await checkMongoHealth(), true)

        // Subsequent call after ready should reuse existing client without constructing another
        const afterReady = await connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test')
        assert.strictEqual(harness.clientCount, 1)
        assert.strictEqual(afterReady.client, results[0].client)
        assert.strictEqual(afterReady.db, results[0].db)
    })

    it('closes partial MongoClient and resets state when connect() rejects, allowing retry', async () => {
        const harness = createFakeMongoHarness({
            connectDelayMs: 10,
            failConnectOnce: true,
        })
        setMongoClientFactoryForTests(harness.factory)

        const attempts = await Promise.allSettled([
            connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test'),
            connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test'),
        ])
        assert.strictEqual(attempts[0].status, 'rejected')
        assert.strictEqual(attempts[1].status, 'rejected')
        assert.strictEqual(harness.clientCount, 1)
        assert.strictEqual(harness.closeCount, 1, 'partial client must be closed on failure')
        assert.throws(() => getDb(), /MongoDB not connected/)

        const recovered = await connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test')
        assert.strictEqual(harness.clientCount, 2)
        assert.strictEqual(getDb(), recovered.db)
    })

    it('closes partial MongoClient and resets state when ping() rejects, allowing retry', async () => {
        const harness = createFakeMongoHarness({
            pingDelayMs: 5,
            failPingOnce: true,
        })
        setMongoClientFactoryForTests(harness.factory)

        await assert.rejects(
            () => connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test'),
            /transient ping failure/
        )
        assert.strictEqual(harness.clientCount, 1)
        assert.strictEqual(harness.closeCount, 1, 'partial client must be closed on ping failure')
        assert.throws(() => getDb(), /MongoDB not connected/)

        const recovered = await connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test')
        assert.strictEqual(harness.clientCount, 2)
        assert.strictEqual(getDb(), recovered.db)
    })

    it('resets state in closeMongo() so a subsequent connectMongo() reconnects cleanly', async () => {
        const harness = createFakeMongoHarness()
        setMongoClientFactoryForTests(harness.factory)

        const first = await connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test')
        await closeMongo()
        assert.strictEqual(harness.closeCount, 1)
        assert.throws(() => getDb(), /MongoDB not connected/)

        const second = await connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test')
        assert.strictEqual(harness.clientCount, 2)
        assert.notStrictEqual(first.client, second.client)
    })
})

describe('parallel index setup and slot_orders migration ordering', () => {
    it('runs independent index creations concurrently while preserving slot_orders migration order', async () => {
        const harness = createFakeMongoHarness({
            indexDelayMs: 15,
            hasLegacySlotOrdersIndex: true,
        })
        setMongoClientFactoryForTests(harness.factory)

        const startedAt = performance.now()
        await connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test')
        const elapsedMs = performance.now() - startedAt

        assert.ok(
            harness.maxConcurrentIndexOps >= 10,
            `expected parallel index creation (got max concurrency ${harness.maxConcurrentIndexOps})`
        )
        // 26 sequential 15ms index calls would take >= 390ms; parallel should finish well under 200ms
        assert.ok(
            elapsedMs < 250,
            `expected parallel index setup to finish quickly (took ${elapsedMs.toFixed(1)}ms)`
        )
        assert.deepStrictEqual(harness.slotOrdersEvents, [
            'create:slot_orders_slot_date_paid',
            'indexes',
            'drop:slot_orders_slot_1_date_1',
        ])
    })

    it('keeps legacy slot_orders index when paid-only index creation fails', async () => {
        const harness = createFakeMongoHarness({
            failPaidOnlyIndex: true,
            hasLegacySlotOrdersIndex: true,
        })
        setMongoClientFactoryForTests(harness.factory)

        await connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test')

        assert.deepStrictEqual(harness.slotOrdersEvents, ['create:slot_orders_slot_date_paid'])
        assert.ok(
            harness.indexedCollections.has('waitlist'),
            'other collections should still be indexed'
        )
    })

    it('does not fail startup or skip other indexes when one collection createIndex rejects', async () => {
        const harness = createFakeMongoHarness({
            failCollectionIndex: 'waitlist',
        })
        setMongoClientFactoryForTests(harness.factory)

        const result = await connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test')
        assert.ok(result.db)
        assert.ok(
            harness.indexedCollections.has('watches'),
            'independent collections should still finish indexing'
        )
        assert.ok(
            harness.indexedCollections.has('mail_messages'),
            'mail_messages should still finish indexing'
        )
    })
})

describe('MongoDB pool configuration and environment overrides', () => {
    it('defaults to maxPoolSize 10 and maxIdleTimeMS 60000', async () => {
        const harness = createFakeMongoHarness()
        setMongoClientFactoryForTests(harness.factory)

        await withSavedEnv(
            {
                MONGODB_MAX_POOL_SIZE: undefined,
                MONGODB_MAX_IDLE_TIME_MS: undefined,
            },
            async () => {
                assert.strictEqual(DEFAULT_MONGO_MAX_POOL_SIZE, 10)
                assert.strictEqual(DEFAULT_MONGO_MAX_IDLE_TIME_MS, 60000)

                await connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test')
                assert.strictEqual(harness.capturedOptions[0]?.maxPoolSize, 10)
                assert.strictEqual(harness.capturedOptions[0]?.maxIdleTimeMS, 60000)
            }
        )
    })

    it('applies valid MONGODB_MAX_POOL_SIZE and MONGODB_MAX_IDLE_TIME_MS overrides', async () => {
        const harness = createFakeMongoHarness()
        setMongoClientFactoryForTests(harness.factory)

        await withSavedEnv(
            {
                MONGODB_URI: 'mongodb://127.0.0.1:27017',
                MONGODB_DB: 'whyknot_test',
                ADMIN_PASSWORD_HASH: VALID_BCRYPT_HASH,
                ADMIN_JWT_SECRET: VALID_JWT_SECRET,
                MONGODB_MAX_POOL_SIZE: '16',
                MONGODB_MAX_IDLE_TIME_MS: '45000',
            },
            async () => {
                const parsed = validateEnv()
                assert.strictEqual(parsed.MONGODB_MAX_POOL_SIZE, 16)
                assert.strictEqual(parsed.MONGODB_MAX_IDLE_TIME_MS, 45000)

                await connectMongo('mongodb://127.0.0.1:27017', 'whyknot_test')
                assert.strictEqual(harness.capturedOptions[0]?.maxPoolSize, 16)
                assert.strictEqual(harness.capturedOptions[0]?.maxIdleTimeMS, 45000)
            }
        )
    })

    it('rejects invalid MONGODB_MAX_POOL_SIZE and MONGODB_MAX_IDLE_TIME_MS in validateEnv()', async () => {
        for (const badPool of ['0', '-2', 'abc', '101', '10.5', '']) {
            await withSavedEnv(
                {
                    MONGODB_URI: 'mongodb://127.0.0.1:27017',
                    MONGODB_DB: 'whyknot_test',
                    ADMIN_PASSWORD_HASH: VALID_BCRYPT_HASH,
                    ADMIN_JWT_SECRET: VALID_JWT_SECRET,
                    MONGODB_MAX_POOL_SIZE: badPool,
                    MONGODB_MAX_IDLE_TIME_MS: undefined,
                },
                () => {
                    assert.throws(
                        () => validateEnv(),
                        /Invalid environment variables/,
                        `expected MONGODB_MAX_POOL_SIZE=${JSON.stringify(badPool)} to fail validation`
                    )
                }
            )
        }

        for (const badIdle of ['0', '-1000', 'abc', '600001', '']) {
            await withSavedEnv(
                {
                    MONGODB_URI: 'mongodb://127.0.0.1:27017',
                    MONGODB_DB: 'whyknot_test',
                    ADMIN_PASSWORD_HASH: VALID_BCRYPT_HASH,
                    ADMIN_JWT_SECRET: VALID_JWT_SECRET,
                    MONGODB_MAX_POOL_SIZE: undefined,
                    MONGODB_MAX_IDLE_TIME_MS: badIdle,
                },
                () => {
                    assert.throws(
                        () => validateEnv(),
                        /Invalid environment variables/,
                        `expected MONGODB_MAX_IDLE_TIME_MS=${JSON.stringify(badIdle)} to fail validation`
                    )
                }
            )
        }

        // Direct fallback in resolveMongoPoolOptions if env is not pre-validated
        assert.deepStrictEqual(
            resolveMongoPoolOptions({
                MONGODB_MAX_POOL_SIZE: 'invalid',
                MONGODB_MAX_IDLE_TIME_MS: '0',
            }),
            {
                maxPoolSize: 10,
                maxIdleTimeMS: 60000,
            }
        )
    })
})
