import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    buildConfirmEndpointUrl,
    classifyConfirmResponse,
    extractConfirmToken,
    getConfirmStateCopy,
    type NewsletterConfirmState,
} from './newsletter-confirm';

describe('extractConfirmToken', () => {
    it('extracts and trims token from query string', () => {
        assert.strictEqual(extractConfirmToken('?token=abc123'), 'abc123');
        assert.strictEqual(extractConfirmToken('?foo=1&token=%20xyz%20'), 'xyz');
    });

    it('returns empty string when token is missing or blank', () => {
        assert.strictEqual(extractConfirmToken(''), '');
        assert.strictEqual(extractConfirmToken('?other=1'), '');
        assert.strictEqual(extractConfirmToken('?token=%20%20'), '');
    });
});

describe('buildConfirmEndpointUrl', () => {
    it('encodes token and trims trailing slashes on base URL', () => {
        assert.strictEqual(
            buildConfirmEndpointUrl('http://localhost:10000/', 'tok+1/2'),
            'http://localhost:10000/api/newsletter/confirm?token=tok%2B1%2F2',
        );
        assert.strictEqual(
            buildConfirmEndpointUrl('https://www.whyknot.live', 'abc123'),
            'https://www.whyknot.live/api/newsletter/confirm?token=abc123',
        );
    });
});

describe('classifyConfirmResponse', () => {
    it('classifies confirmed and already-confirmed 200 responses', () => {
        assert.strictEqual(classifyConfirmResponse(200, { ok: true }), 'confirmed');
        assert.strictEqual(classifyConfirmResponse(200, { ok: true, already: true }), 'already-confirmed');
    });

    it('classifies 400 and 404 responses into missing/invalid token states', () => {
        assert.strictEqual(classifyConfirmResponse(400, { error: 'missing_token' }), 'missing-token');
        assert.strictEqual(classifyConfirmResponse(400, { error: 'invalid_token' }), 'invalid-token');
        assert.strictEqual(classifyConfirmResponse(404, { error: 'invalid_token' }), 'invalid-token');
    });

    it('classifies 500 or malformed 200 responses as server-error', () => {
        assert.strictEqual(classifyConfirmResponse(500, { error: 'server_error' }), 'server-error');
        assert.strictEqual(classifyConfirmResponse(503, null), 'server-error');
        assert.strictEqual(classifyConfirmResponse(200, null), 'server-error');
    });
});

describe('getConfirmStateCopy', () => {
    const allStates: NewsletterConfirmState[] = [
        'verifying',
        'confirmed',
        'already-confirmed',
        'missing-token',
        'invalid-token',
        'server-error',
        'network-error',
    ];

    it('returns declarative copy with no exclamation marks or raw snake_case codes', () => {
        for (const state of allStates) {
            const copy = getConfirmStateCopy(state);
            assert.ok(copy.heading.length > 0);
            assert.ok(copy.body.length > 0);
            assert.strictEqual(copy.heading.includes('!'), false);
            assert.strictEqual(copy.body.includes('!'), false);
            assert.strictEqual(copy.note?.includes('!') ?? false, false);
            assert.strictEqual(/[a-z]+_[a-z]+/.test(copy.body), false);
        }
    });

    it('enables the right controls per state', () => {
        assert.strictEqual(getConfirmStateCopy('confirmed').showSuccessActions, true);
        assert.strictEqual(getConfirmStateCopy('already-confirmed').showSuccessActions, true);
        assert.strictEqual(getConfirmStateCopy('missing-token').showRecoveryForm, true);
        assert.strictEqual(getConfirmStateCopy('invalid-token').showRecoveryForm, true);
        assert.strictEqual(getConfirmStateCopy('server-error').showRetry, true);
        assert.strictEqual(getConfirmStateCopy('network-error').showRetry, true);
    });
});
