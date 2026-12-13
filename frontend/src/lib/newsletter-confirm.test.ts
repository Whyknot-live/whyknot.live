import { describe, it } from 'node:test';
import assert from 'node:assert';
import { confirmNewsletter, describeConfirmResponse, readConfirmToken } from './newsletter-confirm';

describe('readConfirmToken', () => {
    it('reads the token from the query string', () => {
        assert.strictEqual(readConfirmToken('?token=abc123'), 'abc123');
    });

    it('reads it when other parameters come first', () => {
        assert.strictEqual(readConfirmToken('?utm_source=email&token=abc123'), 'abc123');
    });

    // Negative controls: an empty or blank token is not a token, and the page must not call the
    // API with one - the route answers missing_token and the reader sees a dead end.
    it('returns null when the token is absent', () => {
        assert.strictEqual(readConfirmToken(''), null);
        assert.strictEqual(readConfirmToken('?utm_source=email'), null);
    });

    it('returns null when the token is blank', () => {
        assert.strictEqual(readConfirmToken('?token='), null);
        assert.strictEqual(readConfirmToken('?token=%20%20'), null);
    });
});

describe('describeConfirmResponse', () => {
    it('reads a first confirmation from the API, never from the page', () => {
        const outcome = describeConfirmResponse(200, { ok: true });
        assert.strictEqual(outcome.state, 'confirmed');
        assert.strictEqual(outcome.copy.actionHref, '/newsletter');
    });

    it('reads a repeat visit as already confirmed', () => {
        const outcome = describeConfirmResponse(200, { ok: true, already: true });
        assert.strictEqual(outcome.state, 'already');
    });

    it('treats a used or unknown token as invalid', () => {
        assert.strictEqual(describeConfirmResponse(404, { error: 'invalid_token' }).state, 'invalid');
    });

    it('treats a missing token as incomplete rather than confirmed', () => {
        assert.strictEqual(describeConfirmResponse(400, { error: 'missing_token' }).state, 'missing');
    });

    // Negative control: a 200 that does not say ok must never be shown as subscribed.
    it('never claims success on a 200 without ok', () => {
        assert.strictEqual(describeConfirmResponse(200, { error: 'server_error' }).state, 'server_error');
        assert.strictEqual(describeConfirmResponse(200, null).state, 'server_error');
    });

    it('reports a server failure as a failure', () => {
        assert.strictEqual(describeConfirmResponse(500, { error: 'server_error' }).state, 'server_error');
    });
});

describe('confirmNewsletter', () => {
    it('calls the API with the token and reports the confirmation', async () => {
        const seen: string[] = [];
        const outcome = await confirmNewsletter('abc123', {
            apiBase: 'https://api.example.test/',
            fetchImpl: (async (url: string) => {
                seen.push(url);
                return new Response(JSON.stringify({ ok: true }), {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                });
            }) as unknown as typeof fetch,
        });
        assert.strictEqual(outcome.state, 'confirmed');
        assert.deepStrictEqual(seen, ['https://api.example.test/api/newsletter/confirm?token=abc123']);
    });

    it('encodes a token that holds URL characters', async () => {
        const seen: string[] = [];
        await confirmNewsletter('a b&c', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async (url: string) => {
                seen.push(url);
                return new Response(JSON.stringify({ ok: true }), { status: 200 });
            }) as unknown as typeof fetch,
        });
        assert.deepStrictEqual(seen, ['https://api.example.test/api/newsletter/confirm?token=a%20b%26c']);
    });

    // Negative control: no token, no request. The page cannot invent a confirmation.
    it('never calls the API without a token', async () => {
        let called = false;
        const outcome = await confirmNewsletter(null, {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => {
                called = true;
                return new Response('{}', { status: 200 });
            }) as unknown as typeof fetch,
        });
        assert.strictEqual(outcome.state, 'missing');
        assert.strictEqual(called, false);
    });

    // Negative control: a dropped connection is a network problem, not a dead link and not success.
    it('reports a dropped connection as a network error', async () => {
        const outcome = await confirmNewsletter('abc123', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => {
                throw new Error('fetch failed');
            }) as unknown as typeof fetch,
        });
        assert.strictEqual(outcome.state, 'network_error');
    });

    it('survives a response body that is not JSON', async () => {
        const outcome = await confirmNewsletter('abc123', {
            apiBase: 'https://api.example.test',
            fetchImpl: (async () => new Response('<html>oops</html>', { status: 502 })) as unknown as typeof fetch,
        });
        assert.strictEqual(outcome.state, 'server_error');
    });
});
