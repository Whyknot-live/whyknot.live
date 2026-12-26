import { MongoClient, Db, ServerApiVersion } from 'mongodb'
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

async function ensureIndexes(db: Db): Promise<void> {
    // Preserve the index setup order and existing nonfatal warning contract.
    try {
        await db.collection('waitlist').createIndex(
            { email: 1 },
            { unique: true, background: true }
        )
        await db.collection('entitlements').createIndex(
            { email: 1 },
            { unique: true, background: true }
        )
        await db.collection('payment_orders').createIndex(
            { orderId: 1 },
            { unique: true, background: true }
        )
        // Gap-4 dedupe fence (votes/sponsor pattern): one pending order per
        // email|plan|15-minute bucket. Partial so pre-dedupe rows (no dedupeKey) are untouched.
        await db.collection('payment_orders').createIndex(
            { dedupeKey: 1 },
            { unique: true, background: true, partialFilterExpression: { dedupeKey: { $exists: true } } }
        )
        await db.collection('payment_events').createIndex(
            { key: 1 },
            { unique: true, background: true }
        )
        await db.collection('subscriptions').createIndex(
            { subscriptionId: 1 },
            { unique: true, background: true }
        )
        // Same gap-4 dedupe fence for subscription creates (partial; legacy rows untouched).
        await db.collection('subscriptions').createIndex(
            { dedupeKey: 1 },
            { unique: true, background: true, partialFilterExpression: { dedupeKey: { $exists: true } } }
        )
        await db.collection('submissions').createIndex(
            { slug: 1 },
            { unique: true, background: true }
        )
        await db.collection('submissions').createIndex(
            { status: 1, slotDate: 1 },
            { background: true }
        )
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
        const slotOrders = db.collection('slot_orders')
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
        // A rejected pitch releases its address; two waiting or live ones still meet a unique fence.
        // As above: the new fence stands before the old, stricter one goes.
        const submissions = db.collection('submissions')
        try {
            await submissions.createIndex(
                { urlNormalized: 1 },
                {
                    unique: true,
                    background: true,
                    partialFilterExpression: { status: { $in: ['queued', 'changes_requested', 'approved'] } },
                    name: 'submissions_url_not_rejected'
                }
            )
            const existing = await submissions.indexes()
            if (existing.some((index) => index.name === 'urlNormalized_1')) {
                await submissions.dropIndex('urlNormalized_1')
            }
        } catch (error) {
            dbLogger.warn('submissions address index not swapped, the stricter one stays', {
                error: error instanceof Error ? error.message : 'Unknown error'
            })
        }
        await db.collection('slot_orders').createIndex(
            { orderId: 1 },
            { unique: true, background: true }
        )
        // Atomic sponsor checkout holds: one hold document per slot+date.
        // Claims race on this unique index before calling Razorpay; TTL cleans up
        // expired holds in the background while queries always check expiresAt > now.
        await db.collection('slot_holds').createIndex(
            { slot: 1, date: 1 },
            { unique: true, background: true, name: 'slot_holds_slot_date_unique' }
        )
        await db.collection('slot_holds').createIndex(
            { expiresAt: 1 },
            { expireAfterSeconds: 0, background: true, name: 'slot_holds_expires_at_ttl' }
        )
        await db.collection('slot_holds').createIndex(
            { clientIp: 1, expiresAt: 1 },
            { background: true }
        )
        await db.collection('slot_holds').createIndex(
            { email: 1, expiresAt: 1 },
            { background: true }
        )
        await db.collection('slot_events').createIndex(
            { slot: 1, kind: 1 },
            { background: true }
        )
        await db.collection('claims').createIndex(
            { claimId: 1 },
            { unique: true, background: true }
        )
        await db.collection('claims').createIndex(
            { makerHandle: 1, createdAt: -1 },
            { background: true }
        )
        await db.collection('claims').createIndex(
            { status: 1, createdAt: -1 },
            { background: true }
        )
        await db.collection('claims').createIndex(
            { makerId: 1, status: 1 },
            { background: true }
        )
        try {
            await db.collection('claims').createIndex(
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
        await db.collection('makers').createIndex(
            { normalizedHandle: 1 },
            { unique: true, background: true }
        )
        await db.collection('makers').createIndex(
            { email: 1 },
            { unique: true, background: true }
        )
        await db.collection('makers').createIndex(
            { makerId: 1 },
            { unique: true, background: true }
        )
        await db.collection('maker_login_challenges').createIndex(
            { tokenHash: 1 },
            { unique: true, background: true }
        )
        await db.collection('maker_login_challenges').createIndex(
            { expiresAt: 1 },
            { expireAfterSeconds: 0, background: true }
        )
        await db.collection('newsletter_subscribers').createIndex(
            { email: 1 },
            { unique: true, background: true }
        )
        await db.collection('newsletter_subscribers').createIndex(
            { confirmToken: 1 },
            { background: true }
        )
        await db.collection('newsletter_subscribers').createIndex(
            { unsubscribeToken: 1 },
            { unique: true, background: true }
        )
        await db.collection('newsletter_issues').createIndex(
            { slug: 1 },
            { unique: true, background: true }
        )
        await db.collection('newsletter_issues').createIndex(
            { number: -1 },
            { background: true }
        )
        await db.collection('newsletter_sends').createIndex(
            { issueSlug: 1, email: 1 },
            { unique: true, background: true }
        )
        await db.collection('newsletter_sends').createIndex(
            { issueSlug: 1 },
            { background: true }
        )
        // Inbound mail: one row per Message-ID + recipient (a retried delivery stores nothing
        // new), and newest-first reads for the list.
        await db.collection('mail_messages').createIndex(
            { messageKey: 1 },
            { unique: true, background: true }
        )
        await db.collection('mail_messages').createIndex(
            { receivedAt: -1 },
            { background: true }
        )
        // Scanned sites: one row per host (a rescan updates), newest first for the public list.
        await db.collection('site_scans').createIndex(
            { host: 1 },
            { unique: true, background: true }
        )
        await db.collection('site_scans').createIndex(
            { scannedAt: -1 },
            { background: true }
        )
        // Screener reports: one full audit per scanId (utils/screener-reports.ts),
        // removed three years after the scan by the TTL index below.
        await db.collection('screener_reports').createIndex(
            { scanId: 1 },
            { unique: true, background: true }
        )
        if (!(await ensureScreenerReportTtl(db.collection('screener_reports')))) {
            dbLogger.warn('screener_reports three-year TTL index not created')
        }
        // Watches: one row per (site profile, device key), the fence that stops a double click
        // becoming two watchers (utils/watches.ts).
        await db.collection('watches').createIndex(
            { slug: 1, deviceKey: 1 },
            { unique: true, background: true }
        )
        // Watch alerts outbox: one send per (slug, alert type, event, address) — the
        // insert-first claim that dedupes two devices with the same email (GOAL-10).
        await db.collection('watch_alert_sends').createIndex(
            { slug: 1, alertKey: 1, eventId: 1, email: 1 },
            { unique: true, background: true }
        )
        await db.collection('watch_alert_sends').createIndex(
            { status: 1 },
            { background: true }
        )
        // Comment reports: one row per (comment, reporter), the fence that stops a
        // second report by the same person becoming a second vote (Q6 moderation).
        await db.collection('comment_reports').createIndex(
            { commentId: 1, reporterHandle: 1 },
            { unique: true, background: true }
        )
        dbLogger.info('MongoDB indexes created successfully')
    } catch (error) {
        dbLogger.warn('Index creation warning', {
            error: error instanceof Error ? error.message : 'Unknown error'
        })
        // Don't fail on index creation errors in production
    }

    // Add TTL index for automatic cleanup if needed (optional)
    // Uncomment to auto-delete entries after 365 days
    // await db.collection('waitlist').createIndex(
    //   { createdAt: 1 }, 
    //   { expireAfterSeconds: 31536000, background: true }
    // )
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
    if (!client || !readyDb) {
        dbLogger.debug('MongoDB health check: not connected')
        return false
    }
    const healthy = await pingWithinTimeout(() => readyDb!.admin().ping())
    if (healthy) {
        dbLogger.debug('MongoDB health check: healthy')
    } else {
        dbLogger.warn('MongoDB health check failed (ping rejected or timed out)', {
            timeoutMs: MONGO_HEALTH_TIMEOUT_MS,
        })
    }
    return healthy
}
