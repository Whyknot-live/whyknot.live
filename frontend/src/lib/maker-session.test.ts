import { describe, it } from 'node:test'
import assert from 'node:assert'
import {
    buildPortableEditUrl,
    extractEditKeyFromHash,
    MAKER_SESSION_KEY_PREFIX,
    makerSessionKey,
    readMakerSession,
    saveMakerSession,
    stripKeyFromUrl,
    type SessionStorage,
} from './maker-session'

function fakeStorage(): SessionStorage & { map: Map<string, string> } {
    const map = new Map<string, string>()
    return {
        map,
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => {
            map.set(key, value)
        },
    }
}

describe('maker session key', () => {
    it('namespaces the key by slug', () => {
        assert.strictEqual(makerSessionKey('acme'), `${MAKER_SESSION_KEY_PREFIX}acme`)
    })

    it('keeps one listing apart from another', () => {
        assert.notStrictEqual(makerSessionKey('acme'), makerSessionKey('other'))
    })
})

describe('maker session storage', () => {
    it('round-trips a token', () => {
        const storage = fakeStorage()
        saveMakerSession('acme', 'token-1', storage)
        assert.strictEqual(readMakerSession('acme', storage), 'token-1')
    })

    it('returns null for a listing with no key', () => {
        const storage = fakeStorage()
        assert.strictEqual(readMakerSession('acme', storage), null)
    })

    it('keeps the key of one listing out of another', () => {
        const storage = fakeStorage()
        saveMakerSession('acme', 'token-1', storage)
        assert.strictEqual(readMakerSession('other', storage), null)
    })

    it('survives a storage that refuses to write', () => {
        const broken: SessionStorage = {
            getItem: () => null,
            setItem: () => {
                throw new Error('quota exceeded')
            },
        }
        assert.doesNotThrow(() => saveMakerSession('acme', 'token-1', broken))
        assert.strictEqual(readMakerSession('acme', broken), null)
    })

    it('survives a storage that refuses to read', () => {
        const broken: SessionStorage = {
            getItem: () => {
                throw new Error('blocked')
            },
            setItem: () => undefined,
        }
        assert.strictEqual(readMakerSession('acme', broken), null)
    })

    it('does nothing when there is no storage at all', () => {
        assert.doesNotThrow(() => saveMakerSession('acme', 'token-1', null))
        assert.strictEqual(readMakerSession('acme', null), null)
    })
})

describe('portable edit key URL fragments', () => {
    it('extracts key from #key=<token>', () => {
        assert.strictEqual(extractEditKeyFromHash('#key=abc.def.ghi'), 'abc.def.ghi')
        assert.strictEqual(extractEditKeyFromHash('key=abc.def.ghi'), 'abc.def.ghi')
    })

    it('extracts key when other fragment params are present', () => {
        assert.strictEqual(extractEditKeyFromHash('#section=story&key=tok_123'), 'tok_123')
    })

    it('returns null when no key is in the hash', () => {
        assert.strictEqual(extractEditKeyFromHash(''), null)
        assert.strictEqual(extractEditKeyFromHash('#'), null)
        assert.strictEqual(extractEditKeyFromHash('#key='), null)
        assert.strictEqual(extractEditKeyFromHash('#other=1'), null)
    })

    it('strips #key= from a URL while preserving query params and other hash params', () => {
        assert.strictEqual(
            stripKeyFromUrl('https://www.whyknot.live/edit?slug=demo-launch#key=secret-token'),
            'https://www.whyknot.live/edit?slug=demo-launch'
        )
        assert.strictEqual(
            stripKeyFromUrl('https://www.whyknot.live/edit?slug=demo-launch#foo=1&key=secret-token'),
            'https://www.whyknot.live/edit?slug=demo-launch#foo=1'
        )
        assert.strictEqual(
            stripKeyFromUrl('https://www.whyknot.live/edit?slug=demo-launch'),
            'https://www.whyknot.live/edit?slug=demo-launch'
        )
    })

    it('builds a portable edit URL with the key in the fragment only', () => {
        const url = buildPortableEditUrl('https://www.whyknot.live/', 'demo launch', 'tok+1/2')
        assert.strictEqual(
            url,
            'https://www.whyknot.live/edit?slug=demo%20launch#key=tok%2B1%2F2'
        )
        assert.strictEqual(url.includes('?key='), false)
        assert.strictEqual(url.includes('&key='), false)
    })
})
