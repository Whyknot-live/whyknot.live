import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateEnv } from '../utils/env';

const VALID_BCRYPT_2B = `$2b$12$${'a'.repeat(53)}`;
const VALID_SECRET_32 = '0123456789abcdef0123456789abcdef';

function validMinimalEnv(overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
    return {
        MONGODB_URI: 'mongodb://127.0.0.1:27017',
        MONGODB_DB: 'whyknot_test',
        ADMIN_PASSWORD_HASH: VALID_BCRYPT_2B,
        ADMIN_JWT_SECRET: VALID_SECRET_32,
        ...overrides,
    };
}

describe('validateEnv', () => {
    it('accepts a valid minimal environment fixture without reading or mutating process.env', () => {
        const beforeSnapshot = { ...process.env };
        const parsed = validateEnv(validMinimalEnv());

        assert.equal(parsed.MONGODB_URI, 'mongodb://127.0.0.1:27017');
        assert.equal(parsed.MONGODB_DB, 'whyknot_test');
        assert.equal(parsed.ADMIN_PASSWORD_HASH, VALID_BCRYPT_2B);
        assert.equal(parsed.ADMIN_JWT_SECRET, VALID_SECRET_32);
        assert.equal(parsed.MAKER_SESSION_SECRET, undefined);
        assert.deepEqual({ ...process.env }, beforeSnapshot);
    });

    it('accepts valid bcrypt variants ($2a$, $2b$, $2y$) and valid optional enums and secrets', () => {
        for (const prefix of ['$2a$10$', '$2b$12$', '$2y$12$']) {
            const parsed = validateEnv(
                validMinimalEnv({
                    ADMIN_PASSWORD_HASH: `${prefix}${'./Az09'.repeat(8)}abcde`,
                    MAKER_SESSION_SECRET: VALID_SECRET_32,
                    TRUST_PROXY_FORWARDED: '1',
                    LOG_LEVEL: 'warn',
                    RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS: '0',
                    REDIS_URL: 'redis://127.0.0.1:6379',
                    USE_REDIS_RATE_LIMIT: '1',
                }),
            );
            assert.equal(parsed.TRUST_PROXY_FORWARDED, '1');
            assert.equal(parsed.LOG_LEVEL, 'warn');
            assert.equal(parsed.RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS, '0');
            assert.equal(parsed.MAKER_SESSION_SECRET, VALID_SECRET_32);
        }
    });

    it('negative control: rejects missing or empty required variables', () => {
        for (const key of ['MONGODB_URI', 'MONGODB_DB', 'ADMIN_PASSWORD_HASH', 'ADMIN_JWT_SECRET'] as const) {
            const missing = validMinimalEnv();
            delete missing[key];
            assert.throws(
                () => validateEnv(missing),
                /Invalid environment variables/,
                `missing ${key} must fail validateEnv`,
            );

            const empty = validMinimalEnv({ [key]: '' });
            assert.throws(
                () => validateEnv(empty),
                /Invalid environment variables/,
                `empty ${key} must fail validateEnv`,
            );
        }
    });

    it('negative control: rejects malformed bcrypt hashes for ADMIN_PASSWORD_HASH', () => {
        const badHashes = [
            'plaintext-password-that-is-not-bcrypt-at-all',
            `$2b$12$${'a'.repeat(52)}`, // 59 chars (too short)
            `$2c$12$${'a'.repeat(53)}`, // invalid bcrypt version
            `$2b$12$${'!'.repeat(53)}`, // invalid base64 alphabet chars
        ];

        for (const badHash of badHashes) {
            assert.throws(
                () => validateEnv(validMinimalEnv({ ADMIN_PASSWORD_HASH: badHash })),
                /Invalid environment variables/,
                'malformed ADMIN_PASSWORD_HASH must fail validateEnv',
            );
        }
    });

    it('negative control: rejects ADMIN_JWT_SECRET and MAKER_SESSION_SECRET shorter than 32 characters', () => {
        const shortSecret = 'a'.repeat(31);

        assert.throws(
            () => validateEnv(validMinimalEnv({ ADMIN_JWT_SECRET: shortSecret })),
            /Invalid environment variables/,
            '31-character ADMIN_JWT_SECRET must fail validateEnv',
        );

        assert.throws(
            () => validateEnv(validMinimalEnv({ MAKER_SESSION_SECRET: shortSecret })),
            /Invalid environment variables/,
            '31-character MAKER_SESSION_SECRET must fail validateEnv',
        );
    });

    it('negative control: rejects out-of-range enum values for TRUST_PROXY_FORWARDED, LOG_LEVEL, and RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS', () => {
        for (const invalidTrust of ['true', 'false', '2', 'yes']) {
            assert.throws(
                () => validateEnv(validMinimalEnv({ TRUST_PROXY_FORWARDED: invalidTrust })),
                /Invalid environment variables/,
                `TRUST_PROXY_FORWARDED=${invalidTrust} must fail validateEnv`,
            );
        }

        for (const invalidLogLevel of ['trace', 'verbose', 'fatal', 'INFO']) {
            assert.throws(
                () => validateEnv(validMinimalEnv({ LOG_LEVEL: invalidLogLevel })),
                /Invalid environment variables/,
                `LOG_LEVEL=${invalidLogLevel} must fail validateEnv`,
            );
        }

        for (const invalidUnsigned of ['true', 'false', '2', 'yes']) {
            assert.throws(
                () => validateEnv(validMinimalEnv({ RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS: invalidUnsigned })),
                /Invalid environment variables/,
                `RAZORPAY_ALLOW_UNSIGNED_WEBHOOKS=${invalidUnsigned} must fail validateEnv`,
            );
        }
    });
});
