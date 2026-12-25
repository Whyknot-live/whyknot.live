import { describe, it } from 'node:test'
import assert from 'node:assert'
import { createSubmitRouter, type SubmitDb } from '../routes/submit'

const SECRET = 'handle_ownership_test_secret_at_least_32'

type Row = Record<string, unknown>

function matches(row: Row, filter: Row): boolean {
    return Object.entries(filter).every(([key, cond]) => {
        if (cond && typeof cond === 'object' && '$regex' in cond) {
            const { $regex, $options } = cond as { $regex: string; $options: string }
            return typeof row[key] === 'string' && new RegExp($regex, $options).test(row[key])
        }
        if (cond && typeof cond === 'object' && '$in' in cond) return (cond.$in as unknown[]).includes(row[key])
        return row[key] === cond
    })
}

function submitApp(seed: { submissions?: Row[]; claims?: Row[] }, observe: (pipeline: Row[]) => void = () => {}) {
    const stores: Record<string, Row[]> = {
        submissions: [...(seed.submissions ?? [])],
        claims: [...(seed.claims ?? [])],
    }
    const db: SubmitDb = {
        collection(name) {
            const rows = stores[name] ?? (stores[name] = [])
            return {
                findOne: async (filter) => rows.find((row) => matches(row, filter)) ?? null,
                insertOne: async (doc) => rows.push({ ...doc }),
                updateOne: async () => ({}),
                aggregate: (pipeline) => { observe(pipeline); return { toArray: async () => [] } },
            }
        },
    }
    const router = createSubmitRouter({ db: async () => db, secret: () => SECRET })
    let caller = 0
    return async (makerHandle: string) => {
        caller += 1
        const res = await router.request('/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `203.0.113.${caller}` },
            body: JSON.stringify({
                url: `https://listing-${caller}-${stores.submissions.length}.example`,
                name: `Listing ${caller}`,
                tagline: 'A listing',
                makerHandle,
            }),
        })
        return { status: res.status, body: (await res.json()) as { slug?: string; editToken?: string } }
    }
}

const APPROVED = { slug: 'first', makerHandle: 'Alice', status: 'approved', urlNormalized: 'https://first.example' }

describe('listing keys and handle ownership', () => {
    it('reads exactly the calendar window it can assign, not every later submission', async () => {
        let stages: Row[] = []
        const submit = submitApp({}, (p) => { stages = p })
        const { status, body } = await submit('Sample')
        assert.strictEqual(status, 201)
        const { slotDate } = stages[0].$match as { slotDate: { $gte: string; $lt?: string } }
        assert.strictEqual(slotDate.$gte, (body as { slotDate?: string }).slotDate)
        assert.ok(slotDate.$lt, 'booking search has an exclusive end')
        assert.strictEqual(Date.parse(slotDate.$lt) - Date.parse(slotDate.$gte), 90 * 86_400_000)
    })

    it('queues the listing but issues no key when the handle belongs to an approved listing', async () => {
        const submit = submitApp({ submissions: [APPROVED] })
        for (const handle of ['Alice', 'alice', '@ALICE', '  alice  ']) {
            const res = await submit(handle)
            assert.strictEqual(res.status, 201, handle)
            assert.ok(res.body.slug, handle)
            assert.strictEqual(res.body.editToken, undefined, handle)
        }
    })

    it('issues no key when the handle is held by an approved claim', async () => {
        const submit = submitApp({ claims: [{ makerHandle: 'carol', status: 'approved' }] })
        assert.strictEqual((await submit('Carol')).body.editToken, undefined)
    })

    // Negative control: the check must not refuse everyone.
    it('issues a key for a free handle, including one that only resembles a taken one', async () => {
        const submit = submitApp({ submissions: [APPROVED], claims: [{ makerHandle: 'bob', status: 'rejected' }] })
        for (const handle of ['alice2', 'al', 'bob']) {
            assert.ok((await submit(handle)).body.editToken, handle)
        }
    })

    it('issues one key for a new handle and none the second time', async () => {
        const submit = submitApp({})
        assert.ok((await submit('dana')).body.editToken)
        assert.strictEqual((await submit('dana')).body.editToken, undefined)
    })
})
