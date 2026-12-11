import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { decode, sign } from 'hono/jwt'
import submitRouter, {
    authorizeSubmissionPatch,
    buildSubmissionPatchUpdate,
    extractBearerToken,
    makerSessionSecret,
    serializeSubmissionForCaller,
    submitSchema
} from '../routes/submit'
import * as submitModule from '../routes/submit'
import {
    buildSubmissionReviewEmail,
    sendSubmissionReviewEmail
} from '../utils/email'
import {
    MAKER_SESSION_AUDIENCE,
    MAKER_SESSION_TTL_SECONDS,
    signMakerSession,
    verifyMakerSession
} from '../utils/maker-session'

const SECRET = 'maker_session_test_secret_at_least_32_chars'
const OTHER_SECRET = 'a_different_maker_session_secret_32'

describe('maker session tokens', () => {
    it('round-trips a session', async () => {
        const token = await signMakerSession({ slug: 'acme', makerHandle: 'jay' }, SECRET)
        const session = await verifyMakerSession(token, SECRET)
        assert.deepStrictEqual(session, { slug: 'acme', makerHandle: 'jay' })
    })

    it('rejects a tampered token', async () => {
        const token = await signMakerSession({ slug: 'acme', makerHandle: 'jay' }, SECRET)
        const tampered = token.slice(0, -3) + 'abc'
        assert.strictEqual(await verifyMakerSession(tampered, SECRET), null)
    })

    it('rejects an expired token', async () => {
        const token = await sign(
            {
                aud: MAKER_SESSION_AUDIENCE,
                slug: 'acme',
                makerHandle: 'jay',
                exp: Math.floor(Date.now() / 1000) - 10
            },
            SECRET
        )
        assert.strictEqual(await verifyMakerSession(token, SECRET), null)
    })

    it('rejects a token signed with another secret', async () => {
        const token = await signMakerSession({ slug: 'acme', makerHandle: 'jay' }, OTHER_SECRET)
        assert.strictEqual(await verifyMakerSession(token, SECRET), null)
    })

    // Negative control: the admin key can sign maker sessions when no dedicated
    // key is set, so audience separation is the only thing keeping an admin
    // cookie out of the maker routes.
    it('rejects an admin token (audience separation)', async () => {
        const adminToken = await sign(
            { sub: 'admin', exp: Math.floor(Date.now() / 1000) + 3600 },
            SECRET
        )
        assert.strictEqual(await verifyMakerSession(adminToken, SECRET), null)
    })

    it('rejects a token with the wrong audience', async () => {
        const token = await sign(
            {
                aud: 'someone-else',
                slug: 'acme',
                makerHandle: 'jay',
                exp: Math.floor(Date.now() / 1000) + 3600
            },
            SECRET
        )
        assert.strictEqual(await verifyMakerSession(token, SECRET), null)
    })

    it('carries the declared expiry', async () => {
        const token = await signMakerSession({ slug: 'acme', makerHandle: 'jay' }, SECRET)
        const decoded = decode(token)
        const exp = decoded.payload.exp
        assert.ok(typeof exp === 'number')
        assert.ok(Math.abs(exp - (Math.floor(Date.now() / 1000) + MAKER_SESSION_TTL_SECONDS)) <= 2)
    })
})

describe('bearer token extraction', () => {
    it('reads a bearer token', () => {
        assert.strictEqual(extractBearerToken('Bearer abc.def.ghi'), 'abc.def.ghi')
    })

    it('is case insensitive on the scheme', () => {
        assert.strictEqual(extractBearerToken('bearer abc'), 'abc')
    })

    it('returns null for a missing or non-bearer header', () => {
        assert.strictEqual(extractBearerToken(undefined), null)
        assert.strictEqual(extractBearerToken(''), null)
        assert.strictEqual(extractBearerToken('Basic abc'), null)
        assert.strictEqual(extractBearerToken('Bearer'), null)
    })
})

describe('owner-scoped patch authorization', () => {
    const doc = { slug: 'acme', makerHandle: 'jay' }
    const session = { slug: 'acme', makerHandle: 'jay' }

    it('rejects a missing token with 401', () => {
        const result = authorizeSubmissionPatch({ token: null, session: null, doc })
        assert.strictEqual(result.ok, false)
        assert.strictEqual(result.ok === false && result.status, 401)
    })

    it('rejects a session without a verified payload with 401', () => {
        const result = authorizeSubmissionPatch({ token: 'Bearer x', session: null, doc })
        assert.strictEqual(result.ok === false && result.status, 401)
    })

    it('rejects a session for another listing with 403', () => {
        const result = authorizeSubmissionPatch({
            token: 'Bearer x',
            session: { slug: 'someone-else', makerHandle: 'jay' },
            doc
        })
        assert.strictEqual(result.ok === false && result.status, 403)
    })

    it('rejects a session with another maker handle with 403', () => {
        const result = authorizeSubmissionPatch({
            token: 'Bearer x',
            session: { slug: 'acme', makerHandle: 'someone-else' },
            doc
        })
        assert.strictEqual(result.ok === false && result.status, 403)
    })

    it('allows the maker who submitted the listing', () => {
        const result = authorizeSubmissionPatch({ token: 'Bearer x', session, doc })
        assert.strictEqual(result.ok, true)
    })
})

describe('the maker session secret', () => {
    it('prefers a dedicated secret', () => {
        assert.strictEqual(
            makerSessionSecret({ MAKER_SESSION_SECRET: 'dedicated', ADMIN_JWT_SECRET: 'admin' }),
            'dedicated'
        )
    })

    it('falls back to the admin secret so existing deploys keep working', () => {
        assert.strictEqual(makerSessionSecret({ ADMIN_JWT_SECRET: 'admin' }), 'admin')
    })
})

// The public read of a listing: a queued or rejected pitch must not be readable by anyone who
// guesses its slug (slugify(name), then -2, -3). Only an approved listing, or the maker holding
// this listing's session, may see it.
describe('GET /api/submissions/:slug visibility', () => {
    type Visibility = (doc: { slug: string; makerHandle: string; status: string }, session: { slug: string; makerHandle: string } | null) => { visible: boolean; story: boolean }
    const visibility = (submitModule as unknown as { submissionVisibility?: Visibility }).submissionVisibility

    function check(doc: { slug: string; makerHandle: string; status: string }, session: { slug: string; makerHandle: string } | null) {
        if (!visibility) throw new TypeError('submissionVisibility is not exported by routes/submit')
        return visibility(doc, session)
    }

    const queued = { slug: 'acme', makerHandle: 'jay', status: 'queued' }
    const owner = { slug: 'acme', makerHandle: 'jay' }

    it('shows an approved listing to everyone, without the story', () => {
        assert.deepStrictEqual(check({ ...queued, status: 'approved' }, null), { visible: true, story: false })
    })

    it('hides a queued or rejected listing from a stranger', () => {
        assert.strictEqual(check(queued, null).visible, false)
        assert.strictEqual(check({ ...queued, status: 'rejected' }, null).visible, false)
        assert.strictEqual(check({ ...queued, status: 'changes_requested' }, null).visible, false)
    })

    it('shows a queued listing and its story to the maker who owns it', () => {
        assert.deepStrictEqual(check(queued, owner), { visible: true, story: true })
    })

    it('hides a queued listing from a session for another listing', () => {
        assert.strictEqual(check(queued, { slug: 'other', makerHandle: 'jay' }).visible, false)
    })

    it('hides it from a session with another handle on the same slug', () => {
        assert.strictEqual(check(queued, { slug: 'acme', makerHandle: 'someone-else' }).visible, false)
    })
})

describe('PATCH /api/submissions/:slug requires the owning maker', () => {
    const saved = {
        MONGODB_URI: process.env.MONGODB_URI,
        MONGODB_DB: process.env.MONGODB_DB,
        ADMIN_JWT_SECRET: process.env.ADMIN_JWT_SECRET,
        ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
        MAKER_SESSION_SECRET: process.env.MAKER_SESSION_SECRET
    }

    async function withEnv(fn: () => Response | Promise<Response>): Promise<Response> {
        process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017'
        process.env.MONGODB_DB = 'whyknot_test'
        process.env.ADMIN_JWT_SECRET = SECRET
        process.env.ADMIN_PASSWORD_HASH = `$2b$12$${'a'.repeat(53)}`
        delete process.env.MAKER_SESSION_SECRET
        try {
            return await fn()
        } finally {
            for (const [key, value] of Object.entries(saved)) {
                if (value === undefined) delete process.env[key]
                else process.env[key] = value
            }
        }
    }

    it('401s a patch with no maker session (negative control)', async () => {
        const res = await withEnv(() =>
            submitRouter.request('/submissions/acme', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ tagline: 'new tagline' })
            })
        )
        assert.strictEqual(res.status, 401)
        assert.deepStrictEqual(await res.json(), { error: 'unauthorized' })
    })

    it('401s a patch with a garbage bearer token (negative control)', async () => {
        const res = await withEnv(() =>
            submitRouter.request('/submissions/acme', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer not-a-real-token' },
                body: JSON.stringify({ tagline: 'new tagline' })
            })
        )
        assert.strictEqual(res.status, 401)
    })

    it('checks the maker session before any DB read (source guard)', () => {
        const src = readFileSync(new URL('../routes/submit.ts', import.meta.url), 'utf8')
        const start = src.indexOf("router.patch('/submissions/:slug'")
        assert.ok(start > -1, 'the PATCH route must exist')
        const body = src.slice(start)
        const authAt = body.indexOf('extractBearerToken(')
        const denyAt = body.indexOf("error: 'unauthorized'")
        const dbAt = body.indexOf('connectMongo(')
        assert.ok(authAt > -1 && denyAt > -1 && dbAt > -1, 'auth, the 401 and DB calls must all be present')
        assert.ok(authAt < denyAt, 'the maker session must be read before the 401 is returned')
        assert.ok(denyAt < dbAt, 'the 401 must be returned before connectMongo()')
    })

    it('keeps the ownership check before the update (source guard)', () => {
        const src = readFileSync(new URL('../routes/submit.ts', import.meta.url), 'utf8')
        const start = src.indexOf("router.patch('/submissions/:slug'")
        const body = src.slice(start)
        const authzAt = body.indexOf('authorizeSubmissionPatch(')
        const updateAt = body.indexOf('updateOne(')
        assert.ok(authzAt > -1 && updateAt > -1, 'both the ownership check and the update must exist')
        assert.ok(authzAt < updateAt, 'the ownership check must precede the update')
    })

    it('no longer carries the open free-edit TODO (source guard)', () => {
        const src = readFileSync(new URL('../routes/submit.ts', import.meta.url), 'utf8')
        assert.ok(
            !src.includes('require a maker-auth session here'),
            'the free-edit TODO must be gone now that the session exists'
        )
    })
})

describe('submitSchema optional makerEmail', () => {
    const base = {
        url: 'https://acmenotes.example',
        name: 'Acme Notes',
        tagline: 'Fast local-first notes',
        topics: ['productivity'],
        makerHandle: '@acme',
        story: 'Built for speed.'
    }

    it('accepts a submission without makerEmail or with a blank makerEmail', () => {
        const withoutEmail = submitSchema.safeParse(base)
        assert.strictEqual(withoutEmail.success, true)
        assert.strictEqual(withoutEmail.data?.makerEmail, undefined)

        const blankEmail = submitSchema.safeParse({ ...base, makerEmail: '   ' })
        assert.strictEqual(blankEmail.success, true)
        assert.strictEqual(blankEmail.data?.makerEmail, undefined)
    })

    it('accepts a valid optional makerEmail and rejects an invalid one', () => {
        const valid = submitSchema.safeParse({ ...base, makerEmail: 'Maker@Acme.dev' })
        assert.strictEqual(valid.success, true)
        assert.strictEqual(valid.data?.makerEmail, 'Maker@Acme.dev')

        const invalid = submitSchema.safeParse({ ...base, makerEmail: 'not-an-email' })
        assert.strictEqual(invalid.success, false)
    })
})

describe('serializeSubmissionForCaller', () => {
    const reviewedAt = new Date('2026-12-11T10:30:00.000Z')
    const baseDoc = {
        slug: 'acme-notes',
        name: 'Acme Notes',
        tagline: 'Fast local-first notes',
        topics: ['productivity'],
        makerHandle: '@acme',
        slotDate: '2027-01-12',
        status: 'changes_requested',
        url: 'https://acmenotes.example',
        story: 'Built for offline speed.',
        makerEmail: 'maker@acme.dev',
        reviewReason: 'Please tighten the tagline.',
        reviewedAt
    }
    const owner = { slug: 'acme-notes', makerHandle: '@acme' }

    it('returns reviewReason and reviewedAt to the owning maker and never leaks makerEmail', () => {
        const res = serializeSubmissionForCaller(baseDoc, owner)
        assert.ok(res && 'reviewReason' in res)
        assert.strictEqual(res.story, 'Built for offline speed.')
        assert.strictEqual(res.reviewReason, 'Please tighten the tagline.')
        assert.strictEqual(res.reviewedAt, '2026-12-11T10:30:00.000Z')
        assert.strictEqual('makerEmail' in res, false)
    })

    it('returns reviewReason and reviewedAt to the owner on a rejected listing', () => {
        const res = serializeSubmissionForCaller({ ...baseDoc, status: 'rejected' }, owner)
        assert.ok(res && 'reviewReason' in res)
        assert.strictEqual(res.reviewReason, 'Please tighten the tagline.')
        assert.strictEqual(res.reviewedAt, '2026-12-11T10:30:00.000Z')
        assert.strictEqual('makerEmail' in res, false)
    })

    it('returns null (404) for unauthenticated callers on changes_requested and rejected listings', () => {
        assert.strictEqual(serializeSubmissionForCaller(baseDoc, null), null)
        assert.strictEqual(serializeSubmissionForCaller({ ...baseDoc, status: 'rejected' }, null), null)
    })

    it('omits story, reviewReason, reviewedAt, and makerEmail for public callers on approved listings', () => {
        const res = serializeSubmissionForCaller({ ...baseDoc, status: 'approved' }, null)
        assert.ok(res)
        assert.strictEqual('story' in res, false)
        assert.strictEqual('reviewReason' in res, false)
        assert.strictEqual('reviewedAt' in res, false)
        assert.strictEqual('makerEmail' in res, false)
    })
})

describe('PATCH /api/submissions/:slug status transitions', () => {
    const now = new Date('2026-12-11T12:00:00.000Z')
    const reviewedAt = new Date('2026-12-11T10:30:00.000Z')

    it('allows editing a queued listing without altering its status', () => {
        const plan = buildSubmissionPatchUpdate(
            { status: 'queued' },
            { tagline: 'Sharper tagline' },
            now
        )
        assert.strictEqual(plan.ok, true)
        if (!plan.ok) return
        assert.strictEqual(plan.requeued, false)
        assert.strictEqual(plan.update.tagline, 'Sharper tagline')
        assert.strictEqual(plan.update.status, undefined)
        assert.strictEqual(plan.update.resubmittedAt, undefined)
    })

    it('unlocks changes_requested edits, transitions back to queued, and preserves audit fields', () => {
        const plan = buildSubmissionPatchUpdate(
            {
                status: 'changes_requested',
                reviewReason: 'Add live demo link',
                reviewedAt
            },
            { tagline: 'Local-first notes with live sync', story: 'Demo at https://demo.example' },
            now
        )
        assert.strictEqual(plan.ok, true)
        if (!plan.ok) return
        assert.strictEqual(plan.requeued, true)
        assert.strictEqual(plan.update.status, 'queued')
        assert.strictEqual(plan.update.resubmittedAt, now)
        assert.strictEqual(plan.update.previousReviewReason, 'Add live demo link')
        assert.strictEqual(plan.update.previousReviewedAt, reviewedAt)
        assert.strictEqual(plan.update.reviewReason, null)
        assert.strictEqual(plan.update.reviewedAt, null)
        assert.strictEqual(plan.update.tagline, 'Local-first notes with live sync')
    })

    it('keeps approved and rejected listings locked with 409', () => {
        const approved = buildSubmissionPatchUpdate({ status: 'approved' }, { tagline: 'New' }, now)
        assert.deepStrictEqual(approved, { ok: false, status: 409, error: 'locked' })

        const rejected = buildSubmissionPatchUpdate({ status: 'rejected' }, { tagline: 'New' }, now)
        assert.deepStrictEqual(rejected, { ok: false, status: 409, error: 'locked' })
    })
})

describe('submission review decision email', () => {
    const savedEnv = {
        ENABLE_EMAIL: process.env.ENABLE_EMAIL,
        RESEND_API_KEY: process.env.RESEND_API_KEY,
        EMAIL_FROM: process.env.EMAIL_FROM
    }

    async function withEmailEnv(
        overrides: Record<string, string | undefined>,
        run: () => Promise<void>
    ) {
        for (const [k, v] of Object.entries(overrides)) {
            if (v === undefined) delete process.env[k]
            else process.env[k] = v
        }
        try {
            await run()
        } finally {
            for (const [k, v] of Object.entries(savedEnv)) {
                if (v === undefined) delete process.env[k]
                else process.env[k] = v
            }
        }
    }

    it('builds escaped HTML and text with decision, reviewer note, and status/edit links', () => {
        const msg = buildSubmissionReviewEmail({
            slug: 'acme-notes',
            name: 'Acme <Notes>',
            status: 'changes_requested',
            reviewReason: 'Tighten tagline & add <demo>',
            siteBase: 'https://www.whyknot.live'
        })
        assert.match(msg.subject, /Changes requested/)
        assert.ok(msg.text.includes('Tighten tagline & add <demo>'))
        assert.ok(msg.text.includes('https://www.whyknot.live/launches/acme-notes'))
        assert.ok(msg.text.includes('https://www.whyknot.live/edit?slug=acme-notes'))
        assert.ok(msg.html.includes('&lt;demo&gt;'))
        assert.ok(!msg.html.includes('<demo>'))
        assert.ok(msg.html.includes('https://www.whyknot.live/launches/acme-notes'))
        assert.ok(msg.html.includes('https://www.whyknot.live/edit?slug=acme-notes'))
    })

    it('sends one email when ENABLE_EMAIL=1 and RESEND_API_KEY is set', async () => {
        await withEmailEnv({ ENABLE_EMAIL: '1', RESEND_API_KEY: 're_test_key' }, async () => {
            const sent: Array<{ to: string[]; subject: string }> = []
            const res = await sendSubmissionReviewEmail(
                {
                    to: 'maker@acme.dev',
                    slug: 'acme-notes',
                    name: 'Acme Notes',
                    status: 'changes_requested',
                    reviewReason: 'Please clarify tagline.',
                    siteBase: 'https://www.whyknot.live'
                },
                {
                    send: async (payload) => {
                        sent.push({ to: payload.to, subject: payload.subject })
                        return { data: { id: 'email_123' }, error: null }
                    }
                }
            )
            assert.strictEqual(res.ok, true)
            assert.strictEqual(sent.length, 1)
            assert.deepStrictEqual(sent[0].to, ['maker@acme.dev'])
        })
    })

    it('skips cleanly when ENABLE_EMAIL is disabled', async () => {
        await withEmailEnv({ ENABLE_EMAIL: '0', RESEND_API_KEY: 're_test_key' }, async () => {
            let called = false
            const res = await sendSubmissionReviewEmail(
                {
                    to: 'maker@acme.dev',
                    slug: 'acme-notes',
                    name: 'Acme Notes',
                    status: 'approved'
                },
                {
                    send: async () => {
                        called = true
                        return { data: { id: 'email_123' }, error: null }
                    }
                }
            )
            assert.strictEqual(res.ok, false)
            assert.strictEqual(res.reason, 'disabled')
            assert.strictEqual(called, false)
        })
    })

    it('returns ok:false without throwing when Resend errors or times out', async () => {
        await withEmailEnv({ ENABLE_EMAIL: '1', RESEND_API_KEY: 're_test_key' }, async () => {
            const errRes = await sendSubmissionReviewEmail(
                {
                    to: 'maker@acme.dev',
                    slug: 'acme-notes',
                    name: 'Acme Notes',
                    status: 'rejected',
                    reviewReason: 'Out of scope'
                },
                {
                    send: async () => {
                        throw new Error('network down')
                    }
                }
            )
            assert.strictEqual(errRes.ok, false)
            assert.strictEqual(errRes.reason, 'error')

            const timeoutRes = await sendSubmissionReviewEmail(
                {
                    to: 'maker@acme.dev',
                    slug: 'acme-notes',
                    name: 'Acme Notes',
                    status: 'changes_requested',
                    reviewReason: 'Update tagline'
                },
                {
                    send: () => new Promise(() => {}),
                    timeoutMs: 15
                }
            )
            assert.strictEqual(timeoutRes.ok, false)
            assert.strictEqual(timeoutRes.reason, 'error')
            assert.strictEqual(timeoutRes.error, 'timeout')
        })
    })
})
