import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    VERIFY_FAILED_COPY,
    persistentLinkAttempt,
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

    it('reports whether the sign-in can actually be read back', () => {
        const signIn = { token: 'fixture', handle: 'sample' };
        assert.strictEqual(saveMakerSignIn(signIn, { ...memory(), setItem() { throw new Error('full'); } }), false);
        assert.strictEqual(saveMakerSignIn(signIn, { ...memory(), setItem() {} }), false);
        assert.strictEqual(saveMakerSignIn(signIn, memory()), true);
    });

    it('preserves a link with blocked storage and retries a late write without a second exchange', async () => {
        const db = memory();
        let mode: 'blocked' | 'last-write' | 'ok' = 'blocked';
        let exchanges = 0;
        const store = {
            ...db,
            setItem(key: string, value: string) {
                if (mode === 'blocked' || (mode === 'last-write' && value.startsWith('{'))) throw new Error('quota');
                db.setItem(key, value);
            },
        };
        const deps = answering(200, { ok: true, token: 'local-receipt', maker: { makerHandle: 'sample' } });
        const attempt = persistentLinkAttempt({ ...deps, fetchImpl: (async () => {
            exchanges++;
            return deps.fetchImpl('https://api.example');
        }) as typeof fetch }, store);
        assert.deepStrictEqual(await attempt('fixture'), { kind: 'failed' });
        assert.strictEqual(exchanges, 0);
        mode = 'last-write';
        assert.deepStrictEqual(await attempt('fixture'), { kind: 'failed' });
        assert.strictEqual(exchanges, 1);
        mode = 'ok';
        assert.strictEqual((await attempt('fixture')).kind, 'signed_in');
        assert.strictEqual(exchanges, 1);
        assert.deepStrictEqual(readMakerSignIn(store), { token: 'local-receipt', handle: 'sample' });
        assert.strictEqual(db.length, 1);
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
