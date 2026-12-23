import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import {
    RANK_INPUT_FIELDS,
    SLOT_CAPACITY_PER_DAY,
    SLOT_CURRENCY,
    SLOT_EVENT_KINDS,
    SLOT_WINDOW_DAYS,
    SPONSORED_SLOTS,
    assembleSponsorMetrics,
    buildSlotEventsMetricsPipeline,
    buildSlotOrdersMetricsPipeline,
    computeSponsorMetrics,
    getSlotDateRange
} from '../routes/sponsor'
import {
    buildClaimsMedianReviewTimePipeline,
    extractMedianReviewTimeMs
} from '../routes/admin-claims'

// Helper simulating the exact MongoDB aggregation pipelines in-memory so unit
// tests run deterministically without requiring a live MongoDB server.
function runSlotOrdersPipelineLocal(
    docs: Array<{ status?: unknown; date?: unknown; amount?: unknown }>,
    dates: string[]
) {
    const matched = docs.filter((d) => d.status === 'paid' || d.status === 'conflict')
    const paid = matched.filter((d) => d.status === 'paid')
    const conflicts = matched.filter((d) => d.status === 'conflict')
    const revenuePaise = paid.reduce((sum, d) => sum + (typeof d.amount === 'number' ? d.amount : 0), 0)
    const paidInWindow = paid.reduce(
        (sum, d) => sum + (typeof d.date === 'string' && dates.includes(d.date) ? 1 : 0),
        0
    )
    return {
        paid: paid.length > 0 ? [{ revenuePaise, paidInWindow }] : [],
        conflicts: conflicts.length > 0 ? [{ count: conflicts.length }] : []
    }
}

function runSlotEventsPipelineLocal(docs: Array<{ slot?: unknown; kind?: unknown }>) {
    const counts = new Map<string, { slot: string; kind: string; count: number }>()
    for (const d of docs) {
        if (
            typeof d.slot !== 'string' ||
            typeof d.kind !== 'string' ||
            !(SPONSORED_SLOTS as readonly string[]).includes(d.slot) ||
            !(SLOT_EVENT_KINDS as readonly string[]).includes(d.kind)
        ) {
            continue
        }
        const key = `${d.slot}:${d.kind}`
        const existing = counts.get(key)
        if (existing) {
            existing.count += 1
        } else {
            counts.set(key, { slot: d.slot, kind: d.kind, count: 1 })
        }
    }
    return [...counts.values()]
}

function runClaimsMedianPipelineLocal(
    docs: Array<{ createdAt?: unknown; reviewedAt?: unknown }>
): Array<{ medianReviewTimeMs: number }> {
    const durations: number[] = []
    for (const d of docs) {
        if (d.reviewedAt === undefined || d.createdAt === undefined) continue
        if (d.reviewedAt === null || d.createdAt === null) continue
        const reviewed = new Date(d.reviewedAt as string | number | Date).valueOf()
        const created = new Date(d.createdAt as string | number | Date).valueOf()
        if (!Number.isFinite(reviewed) || !Number.isFinite(created)) continue
        const durationMs = reviewed - created
        if (durationMs < 0) continue
        durations.push(durationMs)
    }
    if (durations.length === 0) return []
    durations.sort((a, b) => a - b)
    const targetRank = Math.floor(durations.length / 2) + 1
    return [{ medianReviewTimeMs: durations[targetRank - 1] }]
}

function legacyClaimMedian(docs: Array<{ createdAt?: unknown; reviewedAt?: unknown }>): number | null {
    const decided = docs.filter((d) => d.reviewedAt !== undefined && d.createdAt !== undefined)
    const durs = decided
        .map((d) => new Date(d.reviewedAt as Date).valueOf() - new Date(d.createdAt as Date).valueOf())
        .filter((n) => Number.isFinite(n) && n >= 0)
        .sort((a, b) => a - b)
    return durs.length === 0 ? null : durs[Math.floor(durs.length / 2)]
}

describe('sponsor metrics aggregation pipeline and assembly', () => {
    const now = new Date('2026-10-08T12:00:00.000Z')
    const dates = getSlotDateRange(now)

    it('builds a single slot_orders pipeline using $match and $facet', () => {
        const pipeline = buildSlotOrdersMetricsPipeline(dates)
        assert.deepStrictEqual(pipeline[0], { $match: { status: { $in: ['paid', 'conflict'] } } })
        assert.deepStrictEqual(pipeline[1], { $project: { _id: 0, status: 1, date: 1, amount: 1 } })
        assert.ok('$facet' in pipeline[2], 'slot_orders pipeline must use $facet')
    })

    it('builds a slot_events pipeline matching valid slots/kinds and grouping by slot+kind', () => {
        const pipeline = buildSlotEventsMetricsPipeline()
        assert.deepStrictEqual(pipeline[0], {
            $match: {
                slot: { $in: [...SPONSORED_SLOTS] },
                kind: { $in: [...SLOT_EVENT_KINDS] }
            }
        })
        assert.deepStrictEqual(pipeline[1], {
            $group: {
                _id: { slot: '$slot', kind: '$kind' },
                count: { $sum: 1 }
            }
        })
    })

    it('matches computeSponsorMetrics across empty, single-row, mixed, and out-of-window datasets', () => {
        const cases = [
            {
                name: 'empty',
                orders: [],
                events: []
            },
            {
                name: 'single paid in-window + single impression',
                orders: [{ status: 'paid', date: dates[0], amount: 250000 }],
                events: [{ slot: 'launch-boost', kind: 'impression' }]
            },
            {
                name: 'out-of-window paid + conflicts + created + unknown events',
                orders: [
                    { status: 'paid', date: '2020-01-01', amount: 1500000 },
                    { status: 'paid', date: dates[5], amount: 250000 },
                    { status: 'paid', date: dates[6] },
                    { status: 'created', date: dates[1], amount: 250000 },
                    { status: 'conflict', date: dates[2], amount: 250000 },
                    { status: 'conflict', date: '2020-01-02', amount: 1500000 }
                ],
                events: [
                    { slot: 'launch-boost', kind: 'impression' },
                    { slot: 'launch-boost', kind: 'impression' },
                    { slot: 'launch-boost', kind: 'click' },
                    { slot: 'newsletter', kind: 'click' },
                    { slot: 'unknown-slot', kind: 'click' },
                    { slot: 'newsletter', kind: 'hover' }
                ]
            }
        ]

        for (const tc of cases) {
            const paidOrders = tc.orders.filter((o) => o.status === 'paid')
            const conflictOrders = tc.orders.filter((o) => o.status === 'conflict')
            const expected = computeSponsorMetrics({
                paidOrders,
                events: tc.events,
                dates,
                conflictOrders
            })

            const orderFacet = runSlotOrdersPipelineLocal(tc.orders, dates)
            const eventCounts = runSlotEventsPipelineLocal(tc.events)
            assert.ok(eventCounts.length <= 4, `${tc.name}: slot_events group must return at most 4 rows`)

            const actual = assembleSponsorMetrics({
                revenuePaise: orderFacet.paid[0]?.revenuePaise ?? 0,
                paidInWindow: orderFacet.paid[0]?.paidInWindow ?? 0,
                conflicts: orderFacet.conflicts[0]?.count ?? 0,
                eventCounts
            })

            assert.deepStrictEqual(actual, expected, `parity mismatch for case: ${tc.name}`)
            assert.strictEqual(actual.currency, SLOT_CURRENCY)
            assert.strictEqual(actual.windowDays, SLOT_WINDOW_DAYS)
            assert.strictEqual(actual.capacityPerDay, SLOT_CAPACITY_PER_DAY)
            assert.strictEqual(actual.rankInputFieldsContainingSponsored, 0)
            assert.strictEqual(RANK_INPUT_FIELDS.length, 4)
        }
    })
})

describe('admin claims stats median pipeline and extraction', () => {
    it('starts with $match on reviewedAt and createdAt to use the partial index', () => {
        const pipeline = buildClaimsMedianReviewTimePipeline()
        assert.deepStrictEqual(pipeline[0], {
            $match: { reviewedAt: { $exists: true }, createdAt: { $exists: true } }
        })
        assert.ok(
            pipeline.some((stage) => '$setWindowFields' in stage),
            'claims median pipeline must compute rank/count server-side'
        )
    })

    it('extractMedianReviewTimeMs returns null for empty or invalid results', () => {
        assert.strictEqual(extractMedianReviewTimeMs([]), null)
        assert.strictEqual(extractMedianReviewTimeMs([{ medianReviewTimeMs: null }]), null)
        assert.strictEqual(extractMedianReviewTimeMs([{ medianReviewTimeMs: Number.NaN }]), null)
        assert.strictEqual(extractMedianReviewTimeMs([{ medianReviewTimeMs: -5 }]), null)
        assert.strictEqual(extractMedianReviewTimeMs([{ medianReviewTimeMs: 0 }]), 0)
        assert.strictEqual(extractMedianReviewTimeMs([{ medianReviewTimeMs: 4200 }]), 4200)
    })

    it('matches legacy JS median across empty, single, even, odd, invalid-date, and negative-duration datasets', () => {
        const t0 = new Date('2026-10-08T00:00:00.000Z').getTime()
        const makeClaim = (deltaMs: number) => ({
            createdAt: new Date(t0),
            reviewedAt: new Date(t0 + deltaMs)
        })

        const datasets: Array<{ name: string; docs: Array<{ createdAt?: unknown; reviewedAt?: unknown }> }> = [
            { name: 'empty', docs: [] },
            { name: 'pending only', docs: [{ createdAt: new Date(t0) }] },
            { name: 'single valid row', docs: [makeClaim(5000)] },
            { name: 'zero duration', docs: [makeClaim(0)] },
            { name: 'even count (2)', docs: [makeClaim(9000), makeClaim(1000)] },
            { name: 'even count (4)', docs: [makeClaim(400), makeClaim(100), makeClaim(300), makeClaim(200)] },
            { name: 'odd count (3)', docs: [makeClaim(300), makeClaim(100), makeClaim(200)] },
            {
                name: 'mixed invalid dates and negative durations',
                docs: [
                    { createdAt: new Date(t0), reviewedAt: 'not-a-date' },
                    { createdAt: 'bad-date', reviewedAt: new Date(t0) },
                    { createdAt: new Date(t0), reviewedAt: null },
                    makeClaim(-1000),
                    makeClaim(500),
                    makeClaim(1500),
                    makeClaim(2500)
                ]
            },
            {
                name: 'all invalid or negative',
                docs: [
                    { createdAt: new Date(t0), reviewedAt: 'invalid' },
                    makeClaim(-500)
                ]
            }
        ]

        for (const ds of datasets) {
            const expected = legacyClaimMedian(ds.docs)
            const actual = extractMedianReviewTimeMs(runClaimsMedianPipelineLocal(ds.docs))
            assert.strictEqual(actual, expected, `median parity mismatch for dataset: ${ds.name}`)
        }
    })
})

describe('regression guards: no unbounded .find().toArray() in metrics routes and required indexes exist', () => {
    it('GET /sponsor/metrics uses aggregate() and never calls .find(', () => {
        const src = readFileSync(new URL('../routes/sponsor.ts', import.meta.url), 'utf8')
        const start = src.indexOf("router.get('/sponsor/metrics'")
        assert.ok(start > -1, '/sponsor/metrics route must exist')
        const routeBody = src.slice(start)
        assert.strictEqual(routeBody.includes('.find('), false, '/sponsor/metrics must never call .find(')
        assert.ok(routeBody.includes('.aggregate<'), '/sponsor/metrics must use .aggregate()')
        assert.ok(routeBody.includes('buildSlotOrdersMetricsPipeline'), '/sponsor/metrics must use slot_orders pipeline')
        assert.ok(routeBody.includes('buildSlotEventsMetricsPipeline'), '/sponsor/metrics must use slot_events pipeline')
    })

    it('GET /admin/claims?stats=1 uses aggregate() and never calls .find( for decided claims', () => {
        const src = readFileSync(new URL('../routes/admin-claims.ts', import.meta.url), 'utf8')
        const statsStart = src.indexOf("if (c.req.query('stats') === '1')")
        assert.ok(statsStart > -1, 'stats=1 branch must exist in /admin/claims')
        const afterStats = src.slice(statsStart)
        const branchEnd = afterStats.indexOf("const filter: Filter<ClaimDoc>")
        assert.ok(branchEnd > -1, 'stats=1 branch boundary must exist')
        const statsBranch = afterStats.slice(0, branchEnd)
        assert.strictEqual(statsBranch.includes('.find('), false, 'GET /admin/claims?stats=1 must never call .find(')
        assert.ok(statsBranch.includes('.aggregate<'), 'GET /admin/claims?stats=1 must use .aggregate()')
        assert.ok(
            statsBranch.includes('buildClaimsMedianReviewTimePipeline'),
            'GET /admin/claims?stats=1 must use buildClaimsMedianReviewTimePipeline'
        )
    })

    it('connectMongo creates background indexes on slot_orders and claims without TTL on slot_events', () => {
        const src = readFileSync(new URL('../utils/mongo.ts', import.meta.url), 'utf8')
        assert.ok(
            src.includes('{ status: 1, date: 1, amount: 1 }'),
            'mongo.ts must create compound index { status: 1, date: 1, amount: 1 } on slot_orders'
        )
        assert.ok(
            src.includes('{ reviewedAt: 1, createdAt: 1 }'),
            'mongo.ts must create partial index { reviewedAt: 1, createdAt: 1 } on claims'
        )
        assert.ok(
            src.includes('partialFilterExpression: { reviewedAt: { $exists: true } }'),
            'claims reviewedAt index must use partialFilterExpression: { reviewedAt: { $exists: true } }'
        )
        const slotEventsStart = src.indexOf("db.collection('slot_events')")
        const claimsStart = src.indexOf("db.collection('claims')")
        assert.ok(slotEventsStart > -1 && claimsStart > slotEventsStart)
        const slotEventsBlock = src.slice(slotEventsStart, claimsStart)
        assert.strictEqual(
            slotEventsBlock.includes('expireAfterSeconds'),
            false,
            'slot_events must not add a TTL index'
        )
    })
})
