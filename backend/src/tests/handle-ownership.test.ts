import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { createSubmitRouter, type SubmitDb } from '../routes/submit'
import { signMakerAuthSession } from '../utils/maker-session'

const SECRET = 'handle_ownership_test_secret_at_least_32'

type Row = Record<string, unknown>

function matches(row: Row, filter: Row): boolean {
    return Object.entries(filter).every(([key, cond]) => {
        if (key === '$or') return (cond as Row[]).some((branch) => matches(row, branch))
        if (cond && typeof cond === 'object' && '$regex' in cond) {
            const { $regex, $options } = cond as { $regex: string; $options: string }
            return typeof row[key] === 'string' && new RegExp($regex, $options).test(row[key])
        }
        if (cond && typeof cond === 'object' && '$exists' in cond) {
            return (row[key] !== undefined) === cond.$exists
        }
        if (cond && typeof cond === 'object' && '$in' in cond) return (cond.$in as unknown[]).includes(row[key])
        return row[key] === cond
    })
}

function submitApp(seed: { submissions?: Row[]; claims?: Row[]; makers?: Row[] }) {
    const stores: Record<string, Row[]> = {
        submissions: [...(seed.submissions ?? [])],
        claims: [...(seed.claims ?? [])],
        makers: [...(seed.makers ?? [])],
    }
    const db: SubmitDb = {
        collection(name) {
            const rows = stores[name] ?? (stores[name] = [])
            return {
                findOne: async (filter) => rows.find((row) => matches(row, filter)) ?? null,
                insertOne: async (doc) => {
                    await Promise.resolve()
                    const duplicate = doc.status !== 'rejected' && rows.some((row) =>
                        ['queued', 'changes_requested', 'approved'].includes(String(row.status)) &&
                        row.urlNormalized === doc.urlNormalized
                    )
                    if (duplicate) throw Object.assign(new Error('duplicate key'), { code: 11000 })
                    rows.push({ ...doc })
                },
                updateOne: async (filter, update) => {
                    const row = rows.find((one) => matches(one, filter))
                    if (!row) return { matchedCount: 0 }
                    Object.assign(row, (update.$set ?? {}) as Row)
                    return { matchedCount: 1 }
                },
            }
        },
    }
    const router = createSubmitRouter({ db: async () => db, secret: () => SECRET })
    let caller = 0
    const submit = async (
        makerHandle: string,
        options: { url?: string; token?: string; ip?: string } = {}
    ) => {
        caller += 1
        const res = await router.request('/submit', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'CF-Connecting-IP': options.ip ?? `203.0.113.${caller}`,
                ...(options.token ? { Authorization: `Bearer ${options.token}` } : {})
            },
            body: JSON.stringify({
                url: options.url ?? `https://listing-${caller}-${stores.submissions.length}.example`,
                name: `Listing ${caller}`,
                tagline: 'A listing',
                makerHandle,
            }),
        })
        return {
            status: res.status,
            body: (await res.json()) as { slug?: string; editToken?: string; error?: string }
        }
    }
    return Object.assign(submit, { stores })
}

const APPROVED = { slug: 'first', makerHandle: 'Alice', status: 'approved', urlNormalized: 'https://first.example' }

describe('listing keys and handle ownership', () => {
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

function storedSubmission(status: string): Row {
    return {
        slug: 'squatted',
        url: 'https://claimed.example/path?x=1',
        urlNormalized: 'https://claimed.example/path?x=1',
        name: 'Squatted launch',
        tagline: 'The older pitch',
        topics: [],
        makerHandle: 'squatter',
        story: '',
        status,
        slotDate: '2027-01-04',
        createdAt: new Date('2026-12-01T00:00:00.000Z')
    }
}

const CLAIM_URL = 'https://claimed.example/path?x=1'
const OWNER = {
    makerId: 'maker-alice',
    normalizedHandle: 'alice',
    email: 'alice@example.com',
    sessionVersion: 0
}

function ownerClaim() {
    return {
        claimId: 'claim-alice',
        status: 'approved',
        makerHandle: 'alice',
        makerId: OWNER.makerId,
        ownerEmail: OWNER.email,
        domain: 'claimed.example'
    }
}

function ownerToken() {
    return signMakerAuthSession(
        { makerId: OWNER.makerId, makerHandle: 'alice', email: OWNER.email },
        SECRET
    )
}

describe('submission URL ownership and reuse', () => {
    it('lets a rejected URL be submitted again', async () => {
        const submit = submitApp({ submissions: [storedSubmission('rejected')] })
        const res = await submit('fresh-maker', { url: CLAIM_URL })
        assert.strictEqual(res.status, 201)
        assert.strictEqual(submit.stores.submissions.length, 2)
        assert.strictEqual(submit.stores.submissions[1].status, 'queued')
    })

    it('lets the signed-in approved domain owner replace a squatting pitch', async () => {
        const submit = submitApp({
            submissions: [storedSubmission('queued')],
            claims: [ownerClaim()],
            makers: [OWNER]
        })
        assert.strictEqual((await submit('fresh-maker', { url: CLAIM_URL })).status, 409)
        const res = await submit('alice', { url: CLAIM_URL, token: await ownerToken() })
        assert.strictEqual(res.status, 201)
        assert.strictEqual(submit.stores.submissions[0].status, 'rejected')
        assert.strictEqual(submit.stores.submissions[0].reviewReason, 'replaced by the verified owner')
        assert.strictEqual(submit.stores.submissions[1].status, 'queued')
        assert.strictEqual(submit.stores.submissions[1].submittedBy, OWNER.makerId)
    })

    it('keeps queued and changes_requested URLs blocked without their approved owner', async () => {
        for (const status of ['queued', 'changes_requested']) {
            const submit = submitApp({ submissions: [storedSubmission(status)] })
            const res = await submit('fresh-maker', { url: CLAIM_URL })
            assert.strictEqual(res.status, 409, status)
            assert.deepStrictEqual(res.body, { error: 'already_submitted' })
        }
    })

    it('keeps an approved URL blocked even for the approved domain owner', async () => {
        const submit = submitApp({
            submissions: [storedSubmission('approved')],
            claims: [ownerClaim()],
            makers: [OWNER]
        })
        const res = await submit('alice', { url: CLAIM_URL, token: await ownerToken() })
        assert.strictEqual(res.status, 409)
        assert.deepStrictEqual(res.body, { error: 'already_submitted' })
    })

    it('lets only one of two simultaneous live submissions win the unique URL fence', async () => {
        const submit = submitApp({})
        const answers = await Promise.all([
            submit('first', { url: CLAIM_URL, ip: '203.0.113.91' }),
            submit('second', { url: CLAIM_URL, ip: '203.0.113.92' })
        ])
        assert.deepStrictEqual(answers.map((answer) => answer.status).sort(), [201, 409])
        assert.strictEqual(submit.stores.submissions.length, 1)
    })

    it('replaces the all-status URL index with the active-only unique fence', () => {
        const src = readFileSync(new URL('../utils/mongo.ts', import.meta.url), 'utf8')
        const start = src.indexOf("const submissions = db.collection('submissions')")
        const end = src.indexOf("submissions address index not swapped", start)
        assert.ok(start >= 0 && end > start)
        const block = src.slice(start, end)
        assert.match(block, /dropIndex\('urlNormalized_1'\)/)
        assert.ok(block.indexOf('createIndex(') < block.indexOf('dropIndex('), 'the new fence stands before the old one goes')
        assert.match(block, /unique: true/)
        assert.match(
            block,
            /partialFilterExpression: \{ status: \{ \$in: \['queued', 'changes_requested', 'approved'\] \} \}/
        )
    })
})
