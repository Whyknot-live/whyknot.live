import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    VERIFY_FAILED_COPY,
    readSignInHandle,
    readSignInToken,
    requestSignInLink,
    signOutEverywhere,
    verifySignInLink,
} from './maker-sign-in';
import {
    listListingKeys,
    readAnyMakerSession,
    readMakerSignIn,
    saveMakerSession,
    saveMakerSignIn,
} from './maker-session';
import { readSource } from './guard-helpers';

function memory() {
    const rows = new Map<string, string>();
    return {
        getItem: (key: string) => rows.get(key) ?? null,
        setItem: (key: string, value: string) => void rows.set(key, value),
        removeItem: (key: string) => void rows.delete(key),
        key: (index: number) => [...rows.keys()][index] ?? null,
        get length() {
            return rows.size;
        },
    };
}

const answering = (status: number, body: unknown) => ({
    apiBase: 'https://api.example',
    fetchImpl: (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch,
});

const ask = { email: 'a@example.com', makerHandle: '@jay', listingKeys: [] };

describe('maker sign-in', () => {
    it('says sent only when the server says the email left', async () => {
        assert.strictEqual(await requestSignInLink(ask, answering(200, { ok: true, emailSent: true })), 'sent');
        assert.strictEqual(await requestSignInLink(ask, answering(200, { ok: true, emailSent: false })), 'not_sent');
        assert.strictEqual(await requestSignInLink(ask, answering(429, { error: 'rate_limited' })), 'wait');
        assert.strictEqual(await requestSignInLink(ask, answering(500, {})), 'failed');
    });

    it('signs in only on an accepted link', async () => {
        const accepted = await verifySignInLink('t', answering(200, { ok: true, token: 'x', maker: { makerHandle: 'jay' } }));
        assert.deepStrictEqual(accepted, { kind: 'signed_in', signIn: { token: 'x', handle: 'jay' } });
        assert.deepStrictEqual(await verifySignInLink('t', answering(401, { ok: false })), { kind: 'refused' });
        assert.strictEqual(readSignInToken('#token=abc'), 'abc');
        assert.strictEqual(readSignInToken(''), null);
    });

    it('does not promise that a link still works after a failed try', () => {
        assert.doesNotMatch(VERIFY_FAILED_COPY.body, /still works/);
    });

    it('shows the handle the link was mailed for', () => {
        assert.strictEqual(readSignInHandle('#token=abc&handle=jay'), 'jay');
    });

    it('reports signed out everywhere only when the server agrees', async () => {
        assert.strictEqual(await signOutEverywhere('t', answering(200, { ok: true })), true);
        assert.strictEqual(await signOutEverywhere('t', answering(401, { ok: false })), false);
        assert.strictEqual(await signOutEverywhere('t', answering(200, { ok: false })), false);
        assert.strictEqual(await signOutEverywhere('t', answering(500, {})), false);
    });

    it('keeps the sign-in apart from listing keys', () => {
        const storage = memory();
        saveMakerSession('acme', 'listing-key', storage);
        assert.strictEqual(readMakerSignIn(storage), null);
        saveMakerSignIn({ token: 'signed', handle: 'jay' }, storage);
        assert.deepStrictEqual(listListingKeys(storage), ['listing-key']);
        assert.deepStrictEqual(readAnyMakerSession(storage), { slug: 'acme', token: 'listing-key' });
    });

    it('votes, reviews and comments read the sign-in, never a listing key', () => {
        for (const path of ['../components/BoostButton.astro', '../components/SiteReviews.astro', './comment-thread-client.ts']) {
            const source = readSource(import.meta.url, path);
            assert.match(source, /readMakerSignIn\(\)/, path);
            assert.doesNotMatch(source, /readAnyMakerSession/, path);
        }
    });
});
