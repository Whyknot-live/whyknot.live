import { describe, it } from 'node:test';
import assert from 'node:assert';
import { mapWaitlistError } from './waitlist-errors';

describe('mapWaitlistError', () => {
    it('maps every known backend waitlist error code to plain language', () => {
        const codes = [
            'invalid_email',
            'rate_limited',
            'invalid_timestamp',
            'already_exists',
            'server_error',
        ];
        for (const code of codes) {
            const message = mapWaitlistError(code);
            assert.ok(message.length > 0);
            assert.strictEqual(message.includes(code), false, `must not expose raw code ${code}`);
            assert.strictEqual(message.includes('!'), false, 'must follow declarative voice without exclamation marks');
        }
    });

    it('uses status-based fallback when code is missing or unrecognized', () => {
        assert.strictEqual(mapWaitlistError('unknown_code', 429), mapWaitlistError('rate_limited'));
        assert.strictEqual(mapWaitlistError(undefined, 400), mapWaitlistError('invalid_email'));
        assert.strictEqual(mapWaitlistError(null, 500), mapWaitlistError('server_error'));
    });

    it('never leaks unknown snake_case error keys', () => {
        const msg = mapWaitlistError('weird_internal_fault', 418);
        assert.strictEqual(msg, 'Could not save your spot. Please try again.');
        assert.strictEqual(msg.includes('weird_internal_fault'), false);
    });
});
