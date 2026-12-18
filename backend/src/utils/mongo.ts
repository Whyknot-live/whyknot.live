import { MongoClient, Db, ServerApiVersion, type MongoClientOptions } from 'mongodb'
import { dbLogger } from './logger'

export const DEFAULT_MONGO_MAX_POOL_SIZE = 10
export const DEFAULT_MONGO_MAX_IDLE_TIME_MS = 60000

const MIN_MONGO_MAX_POOL_SIZE = 1
const MAX_MONGO_MAX_POOL_SIZE = 100
const MIN_MONGO_MAX_IDLE_TIME_MS = 1
const MAX_MONGO_MAX_IDLE_TIME_MS = 600000

export type MongoClientFactory = (uri: string, options: MongoClientOptions) => MongoClient

const defaultClientFactory: MongoClientFactory = (uri, options) => new MongoClient(uri, options)
let clientFactory: MongoClientFactory = defaultClientFactory

export function setMongoClientFactoryForTests(factory: MongoClientFactory | null): void {
    clientFactory = factory ?? defaultClientFactory
}

function parseBoundedIntEnv(
    raw: string | undefined,
    name: string,
    fallback: number,
    min: number,
    max: number
): number {
    if (raw === undefined) {
        return fallback
    }
    if (!/^\d+$/.test(raw)) {
        dbLogger.warn(`Invalid ${name}, falling back to default`, { raw, fallback })
        return fallback
    }
    const parsed = Number.parseInt(raw, 10)
    if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
        dbLogger.warn(`${name} out of bounds, falling back to default`, { raw, min, max, fallback })
        return fallback
    }
    return parsed
}

export function resolveMongoPoolOptions(env: Record<string, string | undefined> = process.env): {
    maxPoolSize: number
    maxIdleTimeMS: number
} {
    return {
        maxPoolSize: parseBoundedIntEnv(
            env.MONGODB_MAX_POOL_SIZE,
            'MONGODB_MAX_POOL_SIZE',
            DEFAULT_MONGO_MAX_POOL_SIZE,
            MIN_MONGO_MAX_POOL_SIZE,
            MAX_MONGO_MAX_POOL_SIZE
        ),
        maxIdleTimeMS: parseBoundedIntEnv(
            env.MONGODB_MAX_IDLE_TIME_MS,
            'MONGODB_MAX_IDLE_TIME_MS',
            DEFAULT_MONGO_MAX_IDLE_TIME_MS,
            MIN_MONGO_MAX_IDLE_TIME_MS,
            MAX_MONGO_MAX_IDLE_TIME_MS
        ),
    }
}

let client: MongoClient | null = null
let db: Db | null = null
let connectPromise: Promise<{ client: MongoClient; db: Db }> | null = null
let connectGeneration = 0

async function ensureSlotOrdersPaidOnlyIndex(targetDb: Db): Promise<void> {
    // Sponsored slot inventory: one PAID order per slot+date.
    //
    // The legacy index made {slot, date} unique across EVERY status, so an
    // abandoned checkout ('created') blocked that date forever while
    // /sponsor/availability still reported it free. Uniqueness now applies
    // to paid orders only.
    //
    // Order matters: the partial index is created FIRST and the legacy one
    // is dropped only after it exists. If the partial index cannot be
    // created (duplicate paid rows), the old stricter index stays in place
    // rather than leaving the collection with no uniqueness at all.
    const slotOrders = targetDb.collection('slot_orders')
    let paidOnlyIndexReady = false
    try {
        await slotOrders.createIndex(
            { slot: 1, date: 1, status: 1 },
            {
                unique: true,
                background: true,
                partialFilterExpression: { status: 'paid' },
                name: 'slot_orders_slot_date_paid'
            }
        )
        paidOnlyIndexReady = true
    } catch (error) {
        dbLogger.warn('slot_orders paid-only index not created, legacy index kept', {
            error: error instanceof Error ? error.message : 'Unknown error'
        })
    }
    if (paidOnlyIndexReady) {
        try {
            const existing = await slotOrders.indexes()
            if (existing.some((index) => index.name === 'slot_orders_slot_1_date_1')) {
                await slotOrders.dropIndex('slot_orders_slot_1_date_1')
                dbLogger.info('slot_orders legacy all-status index dropped')
            }
        } catch (error) {
            dbLogger.warn('slot_orders legacy index drop failed', {
                error: error instanceof Error ? error.message : 'Unknown error'
            })
        }
    }
}

async function ensureIndexes(targetDb: Db): Promise<void> {
    // Ensure indexes concurrently with background creation to not block startup
    try {
        const results = await Promise.allSettled([
            targetDb.collection('waitlist').createIndex(
                { email: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('entitlements').createIndex(
                { email: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('payment_orders').createIndex(
                { orderId: 1 },
                { unique: true, background: true }
            ),
            // Gap-4 dedupe fence (votes/sponsor pattern): one pending order per
            // email|plan|15-minute bucket. Partial so pre-dedupe rows (no dedupeKey) are untouched.
            targetDb.collection('payment_orders').createIndex(
                { dedupeKey: 1 },
                { unique: true, background: true, partialFilterExpression: { dedupeKey: { $exists: true } } }
            ),
            targetDb.collection('payment_events').createIndex(
                { key: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('subscriptions').createIndex(
                { subscriptionId: 1 },
                { unique: true, background: true }
            ),
            // Same gap-4 dedupe fence for subscription creates (partial; legacy rows untouched).
            targetDb.collection('subscriptions').createIndex(
                { dedupeKey: 1 },
                { unique: true, background: true, partialFilterExpression: { dedupeKey: { $exists: true } } }
            ),
            targetDb.collection('submissions').createIndex(
                { urlNormalized: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('submissions').createIndex(
                { slug: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('submissions').createIndex(
                { status: 1, slotDate: 1 },
                { background: true }
            ),
            ensureSlotOrdersPaidOnlyIndex(targetDb),
            targetDb.collection('slot_orders').createIndex(
                { orderId: 1 },
                { unique: true, background: true }
            ),
            // Atomic sponsor checkout holds: one hold document per slot+date.
            // Claims race on this unique index before calling Razorpay; TTL cleans up
            // expired holds in the background while queries always check expiresAt > now.
            targetDb.collection('slot_holds').createIndex(
                { slot: 1, date: 1 },
                { unique: true, background: true, name: 'slot_holds_slot_date_unique' }
            ),
            targetDb.collection('slot_holds').createIndex(
                { expiresAt: 1 },
                { expireAfterSeconds: 0, background: true, name: 'slot_holds_expires_at_ttl' }
            ),
            targetDb.collection('slot_holds').createIndex(
                { clientIp: 1, expiresAt: 1 },
                { background: true }
            ),
            targetDb.collection('slot_holds').createIndex(
                { email: 1, expiresAt: 1 },
                { background: true }
            ),
            targetDb.collection('slot_events').createIndex(
                { slot: 1, kind: 1 },
                { background: true }
            ),
            targetDb.collection('claims').createIndex(
                { claimId: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('claims').createIndex(
                { makerHandle: 1, createdAt: -1 },
                { background: true }
            ),
            targetDb.collection('claims').createIndex(
                { status: 1, createdAt: -1 },
                { background: true }
            ),
            (async () => {
                try {
                    await targetDb.collection('claims').createIndex(
                        { makerHandle: 1 },
                        {
                            unique: true,
                            background: true,
                            partialFilterExpression: { status: 'approved' },
                            name: 'claims_makerHandle_approved_unique'
                        }
                    )
                } catch (error) {
                    dbLogger.warn('claims approved-only unique index not created', {
                        error: error instanceof Error ? error.message : 'Unknown error'
                    })
                }
            })(),
            targetDb.collection('newsletter_subscribers').createIndex(
                { email: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('newsletter_subscribers').createIndex(
                { confirmToken: 1 },
                { background: true }
            ),
            targetDb.collection('newsletter_subscribers').createIndex(
                { unsubscribeToken: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('newsletter_issues').createIndex(
                { slug: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('newsletter_issues').createIndex(
                { number: -1 },
                { background: true }
            ),
            targetDb.collection('newsletter_sends').createIndex(
                { issueSlug: 1, email: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('newsletter_sends').createIndex(
                { issueSlug: 1 },
                { background: true }
            ),
            // Inbound mail: one row per Message-ID + recipient (a retried delivery stores nothing
            // new), and newest-first reads for the list.
            targetDb.collection('mail_messages').createIndex(
                { messageKey: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('mail_messages').createIndex(
                { receivedAt: -1 },
                { background: true }
            ),
            // Scanned sites: one row per host (a rescan updates), newest first for the public list.
            targetDb.collection('site_scans').createIndex(
                { host: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('site_scans').createIndex(
                { scannedAt: -1 },
                { background: true }
            ),
            // Screener reports: one full audit per scanId (utils/screener-reports.ts).
            // Deliberately no TTL index: T-080 makes report links non-expiring, so
            // nothing may delete a report by age.
            targetDb.collection('screener_reports').createIndex(
                { scanId: 1 },
                { unique: true, background: true }
            ),
            // Watches: one row per (site profile, device key), the fence that stops a double click
            // becoming two watchers (utils/watches.ts).
            targetDb.collection('watches').createIndex(
                { slug: 1, deviceKey: 1 },
                { unique: true, background: true }
            ),
            // Watch alerts outbox: one send per (slug, alert type, event, address) — the
            // insert-first claim that dedupes two devices with the same email (GOAL-10).
            targetDb.collection('watch_alert_sends').createIndex(
                { slug: 1, alertKey: 1, eventId: 1, email: 1 },
                { unique: true, background: true }
            ),
            targetDb.collection('watch_alert_sends').createIndex(
                { status: 1 },
                { background: true }
            ),
            // Comment reports: one row per (comment, reporter), the fence that stops a
            // second report by the same person becoming a second vote (Q6 moderation).
            targetDb.collection('comment_reports').createIndex(
                { commentId: 1, reporterHandle: 1 },
                { unique: true, background: true }
            ),
        ])

        const failures = results.filter(
            (result): result is PromiseRejectedResult => result.status === 'rejected'
        )
        if (failures.length > 0) {
            for (const failure of failures) {
                dbLogger.warn('Index creation warning', {
                    error: failure.reason instanceof Error ? failure.reason.message : 'Unknown error'
                })
            }
        } else {
            dbLogger.info('MongoDB indexes created successfully')
        }
    } catch (error) {
        dbLogger.warn('Index creation warning', {
            error: error instanceof Error ? error.message : 'Unknown error'
        })
        // Don't fail on index creation errors in production
    }
}

export async function connectMongo(uri: string, dbName: string) {
    if (client && db) {
        dbLogger.debug('Using existing MongoDB connection')
        return { client, db }
    }

    if (connectPromise) {
        dbLogger.debug('Awaiting in-flight MongoDB connection')
        return connectPromise
    }

    const myGeneration = connectGeneration
    const activePromise = (async () => {
        let pendingClient: MongoClient | null = null
        try {
            dbLogger.debug('Creating new MongoDB connection', { dbName })
            const { maxPoolSize, maxIdleTimeMS } = resolveMongoPoolOptions()

            // MongoDB Free Tier (M0) Optimizations:
            // - M0 has 500 max connections shared across all apps
            // - Keep default pool conservative (10 per instance) while avoiding 3-connection queueing
            // - Idle timeout of 60s avoids churning connections between bursts
            pendingClient = clientFactory(uri, {
                maxPoolSize,
                minPoolSize: 1,
                maxIdleTimeMS,
                serverSelectionTimeoutMS: 60000, // Allow cold-started Atlas clusters to come back online
                socketTimeoutMS: 60000,
                connectTimeoutMS: 60000,
                retryWrites: true,
                retryReads: true,
                heartbeatFrequencyMS: 10000,
                compressors: ['zlib'],
                serverApi: {
                    version: ServerApiVersion.v1,
                    strict: false,
                    deprecationErrors: true,
                },
                // Bun TLS compatibility - only disable validation in development
                tls: true,
                tlsAllowInvalidCertificates: process.env.NODE_ENV === 'development',
                tlsAllowInvalidHostnames: process.env.NODE_ENV === 'development',
                directConnection: false, // Important for replica sets
            })

            dbLogger.debug('Connecting to MongoDB...')
            await pendingClient.connect()
            const pendingDb = pendingClient.db(dbName)

            // Verify connection
            await pendingDb.admin().ping()
            dbLogger.debug('MongoDB ping successful')

            await ensureIndexes(pendingDb)

            if (myGeneration !== connectGeneration) {
                throw new Error('MongoDB connection closed while connecting')
            }

            client = pendingClient
            db = pendingDb
            dbLogger.info('MongoDB connected and ready', { dbName, maxPoolSize, maxIdleTimeMS })
            return { client: pendingClient, db: pendingDb }
        } catch (error) {
            if (pendingClient) {
                try {
                    await pendingClient.close()
                } catch (closeError) {
                    dbLogger.warn('Failed to close partial MongoClient after connection error', {
                        error: closeError instanceof Error ? closeError.message : 'Unknown error'
                    })
                }
            }
            if (myGeneration === connectGeneration) {
                client = null
                db = null
            }
            throw error
        } finally {
            if (myGeneration === connectGeneration) {
                connectPromise = null
            }
        }
    })()

    connectPromise = activePromise
    return activePromise
}

export function getDb() {
    if (!db) throw new Error('MongoDB not connected')
    return db
}

export async function closeMongo() {
    connectGeneration++
    connectPromise = null
    const activeClient = client
    client = null
    db = null
    if (activeClient) {
        dbLogger.debug('Closing MongoDB connection...')
        await activeClient.close()
        dbLogger.info('MongoDB connection closed')
    }
}

/** Ping bound for /health: under the status page's 10s abort, so a hanging
 *  ping reads unhealthy instead of being shadowed by the page timeout. */
export const MONGO_HEALTH_TIMEOUT_MS = 5000

/** Race one ping against a bound; a hang or a rejection answers false. */
export async function pingWithinTimeout(
    ping: () => Promise<unknown>,
    timeoutMs: number = MONGO_HEALTH_TIMEOUT_MS,
): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const bound = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs)
    })
    const attempt = Promise.resolve().then(ping).then(() => true, () => false)
    const ok = await Promise.race([attempt, bound])
    if (timer) clearTimeout(timer)
    return ok
}

export async function checkMongoHealth(): Promise<boolean> {
    if (!client || !db) {
        dbLogger.debug('MongoDB health check: not connected')
        return false
    }
    const healthy = await pingWithinTimeout(() => db!.admin().ping())
    if (healthy) {
        dbLogger.debug('MongoDB health check: healthy')
    } else {
        dbLogger.warn('MongoDB health check failed (ping rejected or timed out)', {
            timeoutMs: MONGO_HEALTH_TIMEOUT_MS,
        })
    }
    return healthy
}
