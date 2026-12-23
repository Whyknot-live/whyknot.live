import { describe, it } from 'node:test'
import assert from 'node:assert'
import { domainClaimState, type DomainClaim } from './domain-claim'

const approved = new Date('2026-10-01T00:00:00.000Z')

function claim(domain: string, method: DomainClaim['method'] = 'dns'): DomainClaim {
    return { domain, method, approvedAt: approved }
}

describe('domainClaimState', () => {
    it('fails closed when there is no claim', () => {
        assert.deepStrictEqual(
            domainClaimState({ url: 'https://example.com' }),
            { verified: false },
        )
    })

    it('verifies a claim whose domain is the host, ignoring protocol and www', () => {
        const result = domainClaimState({
            url: 'https://www.example.com/work',
            domainClaim: claim('example.com'),
        })
        assert.strictEqual(result.verified, true)
        assert.strictEqual(result.verifiedAt?.toISOString(), approved.toISOString())
    })

    it('rejects a claim for a different host', () => {
        const result = domainClaimState({
            url: 'https://example.com',
            domainClaim: claim('other.example'),
        })
        assert.strictEqual(result.verified, false)
    })

    it('rejects a sibling subdomain the claim does not cover', () => {
        const result = domainClaimState({
            url: 'https://shop.example.com',
            domainClaim: claim('example.com'),
        })
        assert.strictEqual(result.verified, false)
    })

    it('rejects an unparseable site URL', () => {
        const result = domainClaimState({
            url: 'not a url',
            domainClaim: claim('example.com'),
        })
        assert.strictEqual(result.verified, false)
    })

    it('normalizes a stored claim domain with a path or protocol', () => {
        const result = domainClaimState({
            url: 'https://example.com',
            domainClaim: claim('https://WWW.Example.com/notes'),
        })
        assert.strictEqual(result.verified, true)
    })

    it('accepts the backend file and meta methods, not only dns', () => {
        for (const method of ['dns', 'file', 'meta'] as const) {
            assert.strictEqual(
                domainClaimState({ url: 'https://example.com', domainClaim: claim('example.com', method) }).verified,
                true,
            )
        }
    })
})
