/**
 * Before-and-after benchmark comparing legacy `.find().toArray()` JS aggregation
 * against server-side MongoDB aggregation pipelines with supporting indexes.
 *
 * Usage:
 *   MONGODB_URI="mongodb://127.0.0.1:27017" bun run src/scripts/benchmark-metrics.ts
 */
import assert from 'node:assert'
import { MongoClient, ServerApiVersion } from 'mongodb'
import {
    assembleSponsorMetrics,
    buildSlotEventsMetricsPipeline,
    buildSlotOrdersMetricsPipeline,
    computeSponsorMetrics,
    getSlotDateRange,
    type SponsorEventCountRow
} from '../routes/sponsor'
import {
    buildClaimsMedianReviewTimePipeline,
    extractMedianReviewTimeMs
} from '../routes/admin-claims'

const MONGODB_URI = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017'
const BENCHMARK_DB = process.env.BENCHMARK_DB ?? 'whyknot_metrics_benchmark'
const EVENT_COUNT = Number.parseInt(process.env.BENCHMARK_EVENTS ?? '100000', 10)
const CLAIM_COUNT = Number.parseInt(process.env.BENCHMARK_CLAIMS ?? '10000', 10)
const ORDER_COUNT = Number.parseInt(process.env.BENCHMARK_ORDERS ?? '2000', 10)
const ITERATIONS = Number.parseInt(process.env.BENCHMARK_ITERATIONS ?? '10', 10)

type BenchSummary = {
    p50Ms: number
    p95Ms: number
    avgMs: number
    peakHeapDeltaBytes: number
}

function percentile(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
    return sorted[Math.max(0, idx)]
}

function maybeRunGc(): void {
    const maybeGlobal = globalThis as { Bun?: { gc?: (sync?: boolean) => void }; gc?: () => void }
    if (typeof maybeGlobal.Bun?.gc === 'function') {
        maybeGlobal.Bun.gc(true)
    } else if (typeof maybeGlobal.gc === 'function') {
        maybeGlobal.gc()
    }
}

async function measure(fn: () => Promise<unknown>, iterations: number): Promise<BenchSummary> {
    const durations: number[] = []
    let peakHeapDeltaBytes = 0

    for (let i = 0; i < iterations; i += 1) {
        maybeRunGc()
        const heapBefore = process.memoryUsage().heapUsed
        const start = performance.now()
        await fn()
        const elapsed = performance.now() - start
        const heapAfter = process.memoryUsage().heapUsed
        durations.push(elapsed)
        const delta = Math.max(0, heapAfter - heapBefore)
        if (delta > peakHeapDeltaBytes) {
            peakHeapDeltaBytes = delta
        }
    }

    const sorted = [...durations].sort((a, b) => a - b)
    const avgMs = durations.reduce((sum, d) => sum + d, 0) / durations.length
    return {
        p50Ms: Number(percentile(sorted, 50).toFixed(2)),
        p95Ms: Number(percentile(sorted, 95).toFixed(2)),
        avgMs: Number(avgMs.toFixed(2)),
        peakHeapDeltaBytes
    }
}

function formatMb(bytes: number): string {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

async function main() {
    const client = new MongoClient(MONGODB_URI, {
        maxPoolSize: 3,
        serverApi: {
            version: ServerApiVersion.v1,
            strict: false,
            deprecationErrors: true
        }
    })

    await client.connect()
    const db = client.db(BENCHMARK_DB)

    try {
        await db.dropDatabase()
        const slotOrders = db.collection('slot_orders')
        const slotEvents = db.collection('slot_events')
        const claims = db.collection('claims')

        const now = new Date('2026-10-08T12:00:00.000Z')
        const dates = getSlotDateRange(now)

        console.info(
            `Seeding ${ORDER_COUNT} slot_orders, ${EVENT_COUNT} slot_events, and ${CLAIM_COUNT} claims into ${BENCHMARK_DB}...`
        )

        // Seed slot_orders
        const orderDocs = []
        for (let i = 0; i < ORDER_COUNT; i += 1) {
            const mod = i % 10
            const status = mod < 6 ? 'paid' : mod < 8 ? 'created' : 'conflict'
            const inWindow = i < 25
            const date = inWindow ? dates[i % dates.length] : `2025-01-${String((i % 28) + 1).padStart(2, '0')}`
            const slot = i % 2 === 0 ? 'launch-boost' : 'newsletter'
            orderDocs.push({
                orderId: `spon_${i}`,
                email: `sponsor${i}@example.com`,
                slot,
                date,
                url: 'https://example.com',
                amount: slot === 'launch-boost' ? 250000 : 1500000,
                currency: 'INR',
                status,
                createdAt: now
            })
        }
        await slotOrders.insertMany(orderDocs)

        // Seed slot_events in batches of 10,000
        const batchSize = 10_000
        for (let offset = 0; offset < EVENT_COUNT; offset += batchSize) {
            const count = Math.min(batchSize, EVENT_COUNT - offset)
            const batch = new Array(count)
            for (let j = 0; j < count; j += 1) {
                const idx = offset + j
                batch[j] = {
                    slot: idx % 3 === 0 ? 'newsletter' : 'launch-boost',
                    kind: idx % 10 === 0 ? 'click' : 'impression',
                    createdAt: new Date(now.getTime() - (idx % 86_400) * 1000)
                }
            }
            await slotEvents.insertMany(batch, { ordered: false })
        }

        // Seed claims
        const claimDocs = new Array(CLAIM_COUNT)
        for (let i = 0; i < CLAIM_COUNT; i += 1) {
            const createdAt = new Date(now.getTime() - (i + 1) * 60_000)
            if (i % 5 === 0) {
                // Pending claim (no reviewedAt)
                claimDocs[i] = {
                    claimId: `claim_${i}`,
                    makerHandle: `maker_${i}`,
                    domain: `example-${i}.com`,
                    method: 'dns',
                    status: 'pending',
                    createdAt
                }
            } else if (i === 1) {
                // Edge case: invalid reviewedAt
                claimDocs[i] = {
                    claimId: `claim_${i}`,
                    makerHandle: `maker_${i}`,
                    domain: `example-${i}.com`,
                    method: 'dns',
                    status: 'rejected',
                    createdAt,
                    reviewedAt: 'not-a-date'
                }
            } else if (i === 2) {
                // Edge case: negative review duration
                claimDocs[i] = {
                    claimId: `claim_${i}`,
                    makerHandle: `maker_${i}`,
                    domain: `example-${i}.com`,
                    method: 'dns',
                    status: 'rejected',
                    createdAt,
                    reviewedAt: new Date(createdAt.getTime() - 10_000)
                }
            } else {
                const durationMs = ((i * 7919) % 172_800) * 1000
                claimDocs[i] = {
                    claimId: `claim_${i}`,
                    makerHandle: `maker_${i}`,
                    domain: `example-${i}.com`,
                    method: 'meta',
                    status: i % 3 === 0 ? 'rejected' : 'approved',
                    createdAt,
                    reviewedAt: new Date(createdAt.getTime() + durationMs)
                }
            }
        }
        await claims.insertMany(claimDocs, { ordered: false })

        // Create supporting indexes matching backend/src/utils/mongo.ts
        await Promise.all([
            slotOrders.createIndex({ status: 1, date: 1, amount: 1 }, { background: true }),
            slotEvents.createIndex({ slot: 1, kind: 1 }, { background: true }),
            claims.createIndex({ status: 1, createdAt: -1 }, { background: true }),
            claims.createIndex(
                { reviewedAt: 1, createdAt: 1 },
                { background: true, partialFilterExpression: { reviewedAt: { $exists: true } } }
            )
        ])

        const runOldSponsorMetrics = async () => {
            const [paidOrders, events, conflictOrders] = await Promise.all([
                slotOrders.find({ status: 'paid' }).project({ slot: 1, date: 1, amount: 1 }).toArray(),
                slotEvents.find({}).project({ slot: 1, kind: 1 }).toArray(),
                slotOrders.find({ status: 'conflict' }).project({ slot: 1, date: 1 }).toArray()
            ])
            return computeSponsorMetrics({ paidOrders, events, dates, conflictOrders })
        }

        const runNewSponsorMetrics = async () => {
            const [orderFacets, eventCounts] = await Promise.all([
                slotOrders
                    .aggregate<{
                        paid: Array<{ revenuePaise?: number; paidInWindow?: number }>
                        conflicts: Array<{ count?: number }>
                    }>(buildSlotOrdersMetricsPipeline(dates))
                    .toArray(),
                slotEvents
                    .aggregate<SponsorEventCountRow>(buildSlotEventsMetricsPipeline())
                    .toArray()
            ])
            const orderFacet = orderFacets[0]
            const paidSummary = orderFacet?.paid[0]
            return assembleSponsorMetrics({
                revenuePaise: typeof paidSummary?.revenuePaise === 'number' ? paidSummary.revenuePaise : 0,
                paidInWindow: typeof paidSummary?.paidInWindow === 'number' ? paidSummary.paidInWindow : 0,
                conflicts: typeof orderFacet?.conflicts[0]?.count === 'number' ? orderFacet.conflicts[0].count : 0,
                eventCounts
            })
        }

        const runOldClaimStats = async () => {
            const [pending, approved, decided] = await Promise.all([
                claims.countDocuments({ status: 'pending' }),
                claims.countDocuments({ status: 'approved' }),
                claims
                    .find({ reviewedAt: { $exists: true }, createdAt: { $exists: true } })
                    .project({ createdAt: 1, reviewedAt: 1 })
                    .toArray()
            ])
            const durs = decided
                .map((d) => new Date(d.reviewedAt as Date).valueOf() - new Date(d.createdAt as Date).valueOf())
                .filter((n) => Number.isFinite(n) && n >= 0)
                .sort((a, b) => a - b)
            const medianReviewTimeMs = durs.length === 0 ? null : durs[Math.floor(durs.length / 2)]
            return { pending, approved, medianReviewTimeMs }
        }

        const runNewClaimStats = async () => {
            const [pending, approved, medianRows] = await Promise.all([
                claims.countDocuments({ status: 'pending' }),
                claims.countDocuments({ status: 'approved' }),
                claims
                    .aggregate<{ medianReviewTimeMs: number | null }>(buildClaimsMedianReviewTimePipeline())
                    .toArray()
            ])
            return {
                pending,
                approved,
                medianReviewTimeMs: extractMedianReviewTimeMs(medianRows)
            }
        }

        // Verify exact output parity first
        const [oldSponsor, newSponsor, oldClaims, newClaims] = await Promise.all([
            runOldSponsorMetrics(),
            runNewSponsorMetrics(),
            runOldClaimStats(),
            runNewClaimStats()
        ])
        assert.deepStrictEqual(newSponsor, oldSponsor, 'Sponsor metrics output must match legacy calculation exactly')
        assert.deepStrictEqual(newClaims, oldClaims, 'Claim stats output must match legacy calculation exactly')
        console.info('Parity check passed: old and new outputs are identical.')

        // Run benchmarks
        const oldSponsorBench = await measure(runOldSponsorMetrics, ITERATIONS)
        const newSponsorBench = await measure(runNewSponsorMetrics, ITERATIONS)
        const oldClaimsBench = await measure(runOldClaimStats, ITERATIONS)
        const newClaimsBench = await measure(runNewClaimStats, ITERATIONS)

        console.info('\n=== GET /sponsor/metrics ===')
        console.info(
            `Legacy (.find().toArray()): p50=${oldSponsorBench.p50Ms}ms p95=${oldSponsorBench.p95Ms}ms avg=${oldSponsorBench.avgMs}ms peakHeapDelta=${formatMb(oldSponsorBench.peakHeapDeltaBytes)}`
        )
        console.info(
            `Pipeline (.aggregate()):    p50=${newSponsorBench.p50Ms}ms p95=${newSponsorBench.p95Ms}ms avg=${newSponsorBench.avgMs}ms peakHeapDelta=${formatMb(newSponsorBench.peakHeapDeltaBytes)}`
        )

        console.info('\n=== GET /admin/claims?stats=1 ===')
        console.info(
            `Legacy (.find().toArray()): p50=${oldClaimsBench.p50Ms}ms p95=${oldClaimsBench.p95Ms}ms avg=${oldClaimsBench.avgMs}ms peakHeapDelta=${formatMb(oldClaimsBench.peakHeapDeltaBytes)}`
        )
        console.info(
            `Pipeline (.aggregate()):    p50=${newClaimsBench.p50Ms}ms p95=${newClaimsBench.p95Ms}ms avg=${newClaimsBench.avgMs}ms peakHeapDelta=${formatMb(newClaimsBench.peakHeapDeltaBytes)}`
        )
    } finally {
        await db.dropDatabase().catch(() => undefined)
        await client.close()
    }
}

await main()
