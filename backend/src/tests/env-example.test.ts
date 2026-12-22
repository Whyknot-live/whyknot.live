/**
 * Guard for backend/.env.example (env-example scrub, 2026-12-11).
 *
 * The example file ships next to the env schema (src/utils/env.ts:19-33),
 * and copying it verbatim must NOT boot a working admin credential:
 * - ADMIN_PASSWORD_HASH carries a non-bcrypt placeholder (fails the
 *   bcrypt regex at env.ts:21-24 if copied).
 * - ADMIN_JWT_SECRET carries an obviously-fake placeholder under 32
 *   chars (fails the min(32) bound at env.ts:28 if copied).
 * - No comment names a concrete sample password for either value.
 * Values themselves are never echoed in assertion messages (names and
 * lengths only), so a failure cannot leak a planted secret into logs.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'

const GUARDED = ['ADMIN_PASSWORD_HASH', 'ADMIN_JWT_SECRET', 'ADMIN_PASSWORD_PEPPER', 'MAKER_SESSION_SECRET'] as const
const BCRYPT_VALUE = /^\$2[aby]\$\d{1,2}\$[./A-Za-z0-9]{53}$/
const BCRYPT_ANYWHERE = /\$2[aby]\$\d{1,2}\$[./A-Za-z0-9]{53}/
const FAKE_MARKER = /replace|change-me|xxxx|not-a-real/i

function assignments(text: string): Map<string, string> {
    const out = new Map<string, string>()
    for (const line of text.split('\n')) {
        const match = line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/)
        if (match) out.set(match[1], match[2].trim())
    }
    return out
}

function hasDisclosureComment(text: string): boolean {
    return text.split('\n').some((line) =>
        /password|hash/i.test(line) && (
            // quoted concrete sample: `# the hash below is for "ConcreteSample1"`
            /["'](?!<)[^"'\n]{4,}["']/.test(line) ||
            // unquoted concrete sample: `# the hash below is for ConcreteSample1`
            /(?:password|hash)[^\n]*?\bfor\s+(?!<)["']?[A-Za-z0-9][A-Za-z0-9!@#$%&*._-]{5,}/i.test(line)
        ))
}

/** All guard violations in a text, as stable codes. Values are never included. */
function problems(text: string): string[] {
    const found: string[] = []
    const vars = assignments(text)
    for (const name of GUARDED) {
        if (!vars.has(name)) found.push(`missing:${name}`)
    }
    if (BCRYPT_ANYWHERE.test(text)) found.push('bcrypt-shaped-value')

    const hash = vars.get('ADMIN_PASSWORD_HASH')
    if (hash) {
        if (!FAKE_MARKER.test(hash)) found.push('hash-not-obviously-fake')
        if (BCRYPT_VALUE.test(hash)) found.push('hash-bcrypt-shaped')
    }
    const jwt = vars.get('ADMIN_JWT_SECRET')
    if (jwt) {
        if (!FAKE_MARKER.test(jwt)) found.push('jwt-not-obviously-fake')
        if (jwt.length >= 32) found.push(`jwt-too-long:${jwt.length}`)
    }
    // Maker secret mirrors JWT: a copied value must fail the min(32) schema
    // bound (env.ts:33), so a non-empty example value must be fake + short.
    const maker = vars.get('MAKER_SESSION_SECRET')
    if (maker) {
        if (!FAKE_MARKER.test(maker)) found.push('maker-not-obviously-fake')
        if (maker.length >= 32) found.push(`maker-too-long:${maker.length}`)
    }
    // Pepper has no schema length bound (env.ts:27 plain optional), so the
    // guard is hygiene only: empty, or an obviously-fake short placeholder.
    const pepper = vars.get('ADMIN_PASSWORD_PEPPER')
    if (pepper) {
        if (!FAKE_MARKER.test(pepper)) found.push('pepper-not-obviously-fake')
        if (pepper.length >= 32) found.push(`pepper-too-long:${pepper.length}`)
    }
    if (hasDisclosureComment(text)) found.push('sample-password-disclosure')
    return found
}

const realText = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8')
const realProblems = problems(realText)

const CLEAN_FIXTURE = [
    '# Generate password hash: bun run src/scripts/hash-password.ts \'<your-strong-password>\'',
    'ADMIN_PASSWORD_HASH=replace-me-generate-a-bcrypt-hash',
    'ADMIN_JWT_SECRET=replace-me-not-a-real-secret',
    'ADMIN_PASSWORD_PEPPER=',
    'MAKER_SESSION_SECRET=',
].join('\n')

const SYNTHETIC_BCRYPT = `$2b$12$${'A'.repeat(53)}`
const LONG_TOKEN = 'aB3dF6hJ9kL2mN5pQ8sT1vW4zX7cE0gH'

describe('backend/.env.example scrub guard', () => {
    it('keeps every guarded name as an assignment', () => {
        const vars = assignments(realText)
        for (const name of GUARDED) {
            assert.ok(vars.has(name), `${name} must appear as an assignment line`)
        }
    })

    it('contains no bcrypt-shaped value anywhere', () => {
        assert.equal(realProblems.includes('bcrypt-shaped-value'), false, 'a bcrypt-shaped value is present in .env.example')
    })

    it('guards HASH/JWT/MAKER/PEPPER placeholders as obviously fake and schema-failing', () => {
        const guarded = realProblems.filter((p) => p.startsWith('hash-') || p.startsWith('jwt-') || p.startsWith('maker-') || p.startsWith('pepper-'))
        assert.deepEqual(guarded, [], `guarded placeholders must be fake + schema-failing; problems: ${guarded.join(', ')}`)
    })

    it('contains no sample-password disclosure comment', () => {
        assert.equal(
            realProblems.includes('sample-password-disclosure'),
            false,
            'a comment quotes a concrete sample password',
        )
    })

    it('negative control: the clean fixture passes', () => {
        assert.deepEqual(problems(CLEAN_FIXTURE), [])
    })

    it('negative control: a planted bcrypt-shaped hash is flagged', () => {
        const fixture = CLEAN_FIXTURE.replace('replace-me-generate-a-bcrypt-hash', SYNTHETIC_BCRYPT)
        const found = problems(fixture)
        assert.ok(found.includes('bcrypt-shaped-value'), 'planted bcrypt must be flagged anywhere')
        assert.ok(found.includes('hash-bcrypt-shaped'), 'planted bcrypt must be flagged on the hash')
    })

    it('negative control: a planted long token on the JWT secret is flagged', () => {
        assert.ok(LONG_TOKEN.length >= 32, 'fixture token must itself satisfy the >=32 schema bound')
        const fixture = CLEAN_FIXTURE.replace('replace-me-not-a-real-secret', LONG_TOKEN)
        const found = problems(fixture)
        assert.ok(found.includes('jwt-not-obviously-fake'), 'planted token has no fake marker')
        assert.ok(found.some((p) => p.startsWith('jwt-too-long')), 'planted token passes the >=32 bound')
    })

    it('negative control: a missing guarded name is flagged', () => {
        const fixture = CLEAN_FIXTURE.split('\n').filter((l) => !l.startsWith('MAKER_SESSION_SECRET=')).join('\n')
        assert.ok(problems(fixture).includes('missing:MAKER_SESSION_SECRET'))
    })

    it('negative control: a planted long token on the maker secret is flagged', () => {
        const fixture = CLEAN_FIXTURE.replace('MAKER_SESSION_SECRET=', `MAKER_SESSION_SECRET=${LONG_TOKEN}`)
        const found = problems(fixture)
        assert.ok(found.includes('maker-not-obviously-fake'), 'planted maker token has no fake marker')
        assert.ok(found.some((p) => p.startsWith('maker-too-long')), 'planted maker token must be flagged as too long')
    })

    it('negative control: a planted long token on the pepper is flagged', () => {
        const fixture = CLEAN_FIXTURE.replace('ADMIN_PASSWORD_PEPPER=', `ADMIN_PASSWORD_PEPPER=${LONG_TOKEN}`)
        const found = problems(fixture)
        assert.ok(found.includes('pepper-not-obviously-fake'), 'planted pepper token has no fake marker')
        assert.ok(found.some((p) => p.startsWith('pepper-not-obviously-fake') || p.startsWith('pepper-too-long')), 'planted pepper token must be flagged')
    })

    it('negative control: an unquoted sample-password disclosure is flagged', () => {
        const fixture = `${CLEAN_FIXTURE}\n# The hash below is for ConcreteSample1 - CHANGE IT IN PRODUCTION!`
        assert.ok(problems(fixture).includes('sample-password-disclosure'))
    })

    it('negative control: a sample-password disclosure comment is flagged', () => {
        const fixture = `${CLEAN_FIXTURE}\n# The hash below is for "ConcreteSample1" - CHANGE IT IN PRODUCTION!`
        assert.ok(problems(fixture).includes('sample-password-disclosure'))
        assert.deepEqual(problems(CLEAN_FIXTURE), [], "'<your-strong-password>' placeholder syntax must not match")
    })
})

// Every example file, every setting: empty or an obvious filler. The repository is public.
const FILLER = 'replace-me'
const REAL_LOOKING: Array<[string, RegExp]> = [
    ['bcrypt', BCRYPT_ANYWHERE],
    ['password-in-url', /:\/\/(?![^\s@]*replace-me)[^\s/:]+:[^\s/@]+@/],
    ['provider-key', /\b(?:re|sk|pk|rnd|rzp_live|rzp_test|xkeysib)[_-][A-Za-z0-9]{8,}/],
    ['publisher-id', /pub-\d{10,}/],
    ['long-token', /\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{24,}\b/],
]

/** Line numbers and names only, never a value. */
function notFillers(text: string): string[] {
    const found: string[] = []
    text.split('\n').forEach((line, i) => {
        const match = line.match(/^\s*#?\s*([A-Z][A-Z0-9_]*)=(.*)$/)
        if (match && match[2].trim() && !match[2].includes(FILLER)) found.push(`${i + 1}:${match[1]}`)
        for (const [code, pattern] of REAL_LOOKING) if (pattern.test(line)) found.push(`${i + 1}:${code}`)
    })
    return found
}

describe('the tracked example files hold fillers only', () => {
    for (const app of ['admin', 'backend', 'frontend']) {
        it(`${app}/.env.example`, () => {
            const text = readFileSync(new URL(`../../../${app}/.env.example`, import.meta.url), 'utf8')
            assert.deepEqual(notFillers(text), [])
        })
    }

    it('negative control: real-looking values are flagged, set or commented out', () => {
        for (const planted of [
            'PUBLIC_SITE_NAME=Some Site',
            '# SMTP_HOST=smtp.mail-host.net',
            'MONGODB_URI=mongodb+srv://someone:pa55word@cluster.mongodb.net/db',
            '# then use re_8fKq2mZr71LpXw',
            `# token ${LONG_TOKEN}`,
            'PUBLIC_GOOGLE_ADSENSE_ID=ca-pub-1234567890123456',
            '# publisher pub-1234567890123456',
        ]) {
            assert.notDeepEqual(notFillers(planted), [], planted.split('=')[0])
        }
        assert.deepEqual(notFillers('NAME=\n# OTHER=replace-me\nURL=https://replace-me.example.com'), [])
    })
})
