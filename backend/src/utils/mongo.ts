import { MongoClient, Db, ServerApiVersion, type CreateIndexesOptions } from 'mongodb'
import { isDeepStrictEqual } from 'node:util'
import { dbLogger } from './logger'
import { ensureScreenerReportTtl } from './screener-reports'

type MongoConnection = { client: MongoClient; db: Db }

let client: MongoClient | null = null
let readyDb: Db | null = null
let opening: Promise<MongoConnection> | null = null
let closing: Promise<void> | null = null
let generation = 0

export async function connectMongo(uri: string, dbName: string): Promise<MongoConnection> {
    // Do not open another pool while shutdown of the previous one is in flight.
    if (closing) {
        await closing
        return connectMongo(uri, dbName)
    }
    if (client && readyDb) {
        dbLogger.debug('Using existing MongoDB connection')
        return { client, db: readyDb }
    }
    if (opening) return opening

    const attempt = openMongo(uri, dbName, generation)
    opening = attempt
    try {
        return await attempt
    } finally {
        if (opening === attempt) opening = null
    }
}

async function openMongo(uri: string, dbName: string, startGeneration: number): Promise<MongoConnection> {
    dbLogger.debug('Creating new MongoDB connection', { dbName })
    const ensureCurrent = () => {
        if (generation !== startGeneration) throw new Error('MongoDB connection closed before ready')
    }

    // MongoDB Free Tier (M0) Optimizations:
    // - M0 has 500 max connections shared across all apps
    // - Keep pool small (max 5) to avoid exhausting connections
    // - Use aggressive timeouts to free up connections quickly
    const nextClient = new MongoClient(uri, {
        maxPoolSize: 3, // Even more conservative for Render free tier
        minPoolSize: 1,
        maxIdleTimeMS: 10000, // Close idle connections after 10s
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

    try {
        dbLogger.debug('Connecting to MongoDB...')
        await nextClient.connect()
        ensureCurrent()
        const nextDb = nextClient.db(dbName)

        // Verify the connection before making it available to other callers.
        await nextDb.admin().ping()
        ensureCurrent()
        dbLogger.debug('MongoDB ping successful')

        await ensureIndexes(nextDb)
        ensureCurrent()
        client = nextClient
        readyDb = nextDb
        dbLogger.info('MongoDB connected and ready', { dbName })
        return { client: nextClient, db: nextDb }
    } catch (error) {
        // A failed or superseded initialization must not retain its pool.
        try {
            await nextClient.close()
        } catch {
            dbLogger.warn('MongoDB connection cleanup failed')
        }
        throw error
    }
}

type IndexSpec = {
    collection: string
    keys: Record<string, 1 | -1>
    options: CreateIndexesOptions
    required: boolean
}

const unique = { unique: true, background: true }

// Every index gets its own attempt. Required means a missing fence can lose money,
// repeat a letter, or double-count an identity, an address, a slug or a vote.
const INDEX_SPECS: IndexSpec[] = [
    { collection: 'waitlist', keys: { email: 1 }, options: unique, required: true },
    { collection: 'entitlements', keys: { email: 1 }, options: unique, required: true },
    { collection: 'payment_orders', keys: { orderId: 1 }, options: unique, required: true },
    // Partial so pre-dedupe rows (no dedupeKey) are untouched.
    { collection: 'payment_orders', keys: { dedupeKey: 1 }, options: {
        ...unique, partialFilterExpression: { dedupeKey: { $exists: true } }
    }, required: true },
    { collection: 'payment_events', keys: { key: 1 }, options: unique, required: true },
    { collection: 'subscriptions', keys: { subscriptionId: 1 }, options: unique, required: true },
    { collection: 'subscriptions', keys: { dedupeKey: 1 }, options: {
        ...unique, partialFilterExpression: { dedupeKey: { $exists: true } }
    }, required: true },
    // The strict all-status fence is also what the previous release can rebuild.
    // Rejected rows keep their pitch under a released address, not under another index.
    { collection: 'submissions', keys: { urlNormalized: 1 }, options: unique, required: true },
    { collection: 'submissions', keys: { slug: 1 }, options: unique, required: true },
    { collection: 'submissions', keys: { status: 1, slotDate: 1 }, options: { background: true }, required: false },
    // Only paid orders own a date; the legacy all-status index is dropped after this exists.
    { collection: 'slot_orders', keys: { slot: 1, date: 1, status: 1 }, options: {
        ...unique, partialFilterExpression: { status: 'paid' }, name: 'slot_orders_slot_date_paid'
    }, required: true },
    { collection: 'slot_orders', keys: { orderId: 1 }, options: unique, required: true },
    { collection: 'slot_holds', keys: { slot: 1, date: 1 }, options: {
        ...unique, name: 'slot_holds_slot_date_unique'
    }, required: true },
    { collection: 'slot_holds', keys: { expiresAt: 1 }, options: {
        expireAfterSeconds: 0, background: true, name: 'slot_holds_expires_at_ttl'
    }, required: false },
    { collection: 'slot_holds', keys: { clientIp: 1, expiresAt: 1 }, options: { background: true }, required: false },
    { collection: 'slot_holds', keys: { email: 1, expiresAt: 1 }, options: { background: true }, required: false },
    { collection: 'slot_events', keys: { slot: 1, kind: 1 }, options: { background: true }, required: false },
    { collection: 'claims', keys: { claimId: 1 }, options: unique, required: true },
    { collection: 'claims', keys: { makerHandle: 1, createdAt: -1 }, options: { background: true }, required: false },
    { collection: 'claims', keys: { status: 1, createdAt: -1 }, options: { background: true }, required: false },
    { collection: 'claims', keys: { makerId: 1, status: 1 }, options: { background: true }, required: false },
    { collection: 'claims', keys: { makerHandle: 1 }, options: {
        ...unique, partialFilterExpression: { status: 'approved' }, name: 'claims_makerHandle_approved_unique'
    }, required: true },
    { collection: 'claims', keys: { approvalHandleKey: 1 }, options: {
        name: 'approved_handle_key', unique: true,
        partialFilterExpression: { status: 'approved', approvalHandleKey: { $type: 'string' } }
    }, required: true },
    { collection: 'makers', keys: { normalizedHandle: 1 }, options: unique, required: true },
    { collection: 'makers', keys: { email: 1 }, options: unique, required: true },
    { collection: 'makers', keys: { makerId: 1 }, options: unique, required: true },
    { collection: 'maker_login_challenges', keys: { tokenHash: 1 }, options: unique, required: true },
    { collection: 'maker_login_challenges', keys: { expiresAt: 1 }, options: {
        expireAfterSeconds: 0, background: true
    }, required: false },
    { collection: 'maker_mail_slots', keys: { key: 1 }, options: unique, required: true },
    { collection: 'maker_mail_slots', keys: { expiresAt: 1 }, options: {
        expireAfterSeconds: 0, background: true
    }, required: false },
    { collection: 'launch_votes', keys: { slug: 1, voterHandle: 1 }, options: unique, required: true },
    { collection: 'launch_votes', keys: { slug: 1, inboxHash: 1 }, options: {
        ...unique, partialFilterExpression: { inboxHash: { $exists: true } },
        name: 'launch_votes_slug_inboxHash_unique'
    }, required: true },
    { collection: 'review_helpful_votes', keys: { reviewId: 1, voterHandle: 1 }, options: unique, required: true },
    { collection: 'newsletter_subscribers', keys: { email: 1 }, options: unique, required: true },
    { collection: 'newsletter_subscribers', keys: { confirmToken: 1 }, options: { background: true }, required: false },
    { collection: 'newsletter_subscribers', keys: { unsubscribeToken: 1 }, options: unique, required: true },
    { collection: 'newsletter_issues', keys: { slug: 1 }, options: unique, required: true },
    { collection: 'newsletter_issues', keys: { number: -1 }, options: { background: true }, required: false },
    { collection: 'newsletter_sends', keys: { issueSlug: 1, email: 1 }, options: unique, required: true },
    { collection: 'newsletter_sends', keys: { issueSlug: 1 }, options: { background: true }, required: false },
    // A retried delivery stores no second inbound letter.
    { collection: 'mail_messages', keys: { messageKey: 1 }, options: unique, required: true },
    { collection: 'mail_messages', keys: { receivedAt: -1 }, options: { background: true }, required: false },
    { collection: 'site_scans', keys: { host: 1 }, options: unique, required: true },
    { collection: 'site_scans', keys: { scannedAt: -1 }, options: { background: true }, required: false },
    { collection: 'screener_reports', keys: { scanId: 1 }, options: unique, required: false },
    { collection: 'watches', keys: { slug: 1, deviceKey: 1 }, options: unique, required: true },
    { collection: 'watch_alert_sends', keys: { slug: 1, alertKey: 1, eventId: 1, email: 1 }, options: unique, required: true },
    { collection: 'watch_alert_sends', keys: { status: 1 }, options: { background: true }, required: false },
    { collection: 'comment_reports', keys: { commentId: 1, reporterHandle: 1 }, options: unique, required: true },
]

function indexId(spec: IndexSpec): string {
    const keys = Object.entries(spec.keys).map(([key, direction]) => `${key}:${direction}`).join(',')
    return `${spec.collection}:${keys}`
}

let missingRequired: string[] = []
let lastIndexAttempt = 0
let indexRetry: Promise<void> | null = null

export function missingIndexes(): string[] {
    return [...missingRequired]
}

async function createOneIndex(db: Db, spec: IndexSpec): Promise<boolean> {
    try {
        await db.collection(spec.collection).createIndex(spec.keys, spec.options)
        return true
    } catch (error) {
        const detail = { error: error instanceof Error ? error.message : 'Unknown error' }
        // These warnings are part of the old helpers' operational contract.
        if (spec.options.name === 'slot_orders_slot_date_paid') {
            dbLogger.warn('slot_orders paid-only index not created, legacy index kept', detail)
        } else if (spec.options.name === 'claims_makerHandle_approved_unique') {
            dbLogger.warn('claims approved-only unique index not created', detail)
        } else {
            dbLogger.warn('Index creation warning', detail)
        }
        return false
    }
}

async function dropLegacySlotIndex(db: Db): Promise<void> {
    const slotOrders = db.collection('slot_orders')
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

async function verifyRequiredIndexes(db: Db): Promise<void> {
    const required = INDEX_SPECS.filter((spec) => spec.required)
    const collections = [...new Set(required.map((spec) => spec.collection))]
    const found = new Map<string, Awaited<ReturnType<ReturnType<Db['collection']>['indexes']>> | null>()
    await Promise.all(collections.map(async (name) => {
        try {
            found.set(name, await db.collection(name).indexes())
        } catch (error) {
            // A failed read marks only this collection missing; every other read still runs.
            found.set(name, null)
            dbLogger.warn('Index verification warning', {
                error: error instanceof Error ? error.message : 'Unknown error'
            })
        }
    }))
    missingRequired = required.filter((spec) => {
        const actual = found.get(spec.collection)
        if (!actual) return true
        return !actual.some((index) =>
            isDeepStrictEqual(index.key, spec.keys) &&
            index.unique === true &&
            isDeepStrictEqual(index.partialFilterExpression ?? null, spec.options.partialFilterExpression ?? null)
        )
    }).map(indexId)
}

async function ensureIndexes(db: Db, only: IndexSpec[] = INDEX_SPECS): Promise<void> {
    lastIndexAttempt = Date.now()
    const work = only.map(async (spec) => {
        const created = await createOneIndex(db, spec)
        // The paid-only fence must stand before the old, stricter one goes.
        if (created && spec.options.name === 'slot_orders_slot_date_paid') {
            await dropLegacySlotIndex(db)
        }
    })
    if (only === INDEX_SPECS) {
        work.push((async () => {
            if (!(await ensureScreenerReportTtl(db.collection('screener_reports')))) {
                dbLogger.warn('screener_reports three-year TTL index not created')
            }
        })())
    }
    // Creation and verification are both nonfatal: reads stay available and /health reports the gap.
    await Promise.all(work)
    await verifyRequiredIndexes(db)
    if (missingRequired.length === 0) dbLogger.info('MongoDB indexes created successfully')
}

export function getDb() {
    if (!readyDb) throw new Error('MongoDB not connected')
    return readyDb
}

export async function closeMongo(): Promise<void> {
    if (closing) return closing
    const active = client
    const inFlight = opening
    if (!active && !inFlight) return

    // Invalidate both the published and not-yet-published connection before
    // awaiting cleanup; callers arriving during close must wait.
    generation++
    client = null
    readyDb = null
    missingRequired = []
    lastIndexAttempt = 0
    const drain = (async () => {
        if (inFlight) {
            // openMongo cleans up its own client if the attempt is retired.
            await inFlight.catch(() => undefined)
        }
        if (active) {
            dbLogger.debug('Closing MongoDB connection...')
            await active.close()
            dbLogger.info('MongoDB connection closed')
        }
    })()
    closing = drain
    try {
        await drain
    } finally {
        if (closing === drain) closing = null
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
    const currentClient = client
    const db = readyDb
    if (!currentClient || !db) {
        dbLogger.debug('MongoDB health check: not connected')
        return false
    }
    const pingHealthy = await pingWithinTimeout(() => db.admin().ping())
    if (pingHealthy && missingRequired.length > 0 && Date.now() - lastIndexAttempt >= 60_000) {
        if (!indexRetry) {
            const wanted = new Set(missingRequired)
            const retry = INDEX_SPECS.filter((spec) => spec.required && wanted.has(indexId(spec)))
            // Concurrent health requests share one attempt, and a missing fence is retried
            // no more than once a minute instead of turning /health into an index builder.
            indexRetry = ensureIndexes(db, retry).catch((error) => {
                dbLogger.warn('Index retry warning', {
                    error: error instanceof Error ? error.message : 'Unknown error'
                })
            }).finally(() => {
                indexRetry = null
            })
        }
        await indexRetry
    }
    const healthy = pingHealthy && Boolean(client && readyDb) && missingRequired.length === 0
    if (healthy) {
        dbLogger.debug('MongoDB health check: healthy')
    } else if (!pingHealthy) {
        dbLogger.warn('MongoDB health check failed (ping rejected or timed out)', {
            timeoutMs: MONGO_HEALTH_TIMEOUT_MS,
        })
    } else {
        dbLogger.warn('MongoDB health check failed (required indexes missing)', {
            count: missingRequired.length,
        })
    }
    return healthy
}
