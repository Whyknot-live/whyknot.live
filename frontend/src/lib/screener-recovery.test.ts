import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    SCAN_STEP_SCHEDULE,
    classifyReportFailure,
    classifyScanFailure,
} from './screener-recovery';

describe('classifyScanFailure', () => {
    it('classifies network failures as retryable', () => {
        const result = classifyScanFailure(null);
        assert.strictEqual(result.retryable, true);
        assert.strictEqual(result.code, 'NETWORK_UNREACHABLE');
    });

    it('classifies HTTP 408 timeout as retryable', () => {
        const result = classifyScanFailure(408, 'timeout', 'The website took too long to respond (>5s).');
        assert.strictEqual(result.retryable, true);
        assert.strictEqual(result.code, 'TIMEOUT');
        assert.strictEqual(result.message, 'The website took too long to respond (>5s).');
    });

    it('classifies HTTP 429 rate limit as retryable', () => {
        const result = classifyScanFailure(429, 'rate_limited', 'Scan rate limit reached.');
        assert.strictEqual(result.retryable, true);
        assert.strictEqual(result.code, 'RATE_LIMITED');
    });

    it('classifies HTTP 5xx server errors as retryable', () => {
        const res500 = classifyScanFailure(500, 'scan_failed', 'Unable to complete scan.');
        assert.strictEqual(res500.retryable, true);
        assert.strictEqual(res500.code, 'SCAN_FAILED');

        const res503 = classifyScanFailure(503);
        assert.strictEqual(res503.retryable, true);
        assert.strictEqual(res503.code, 'SERVER_ERROR');
    });

    it('classifies HTTP 400 input errors as non-retryable', () => {
        for (const code of ['blocked_host', 'not_html', 'dns_unreachable', 'http_error', 'invalid_request']) {
            const result = classifyScanFailure(400, code, 'Input error');
            assert.strictEqual(result.retryable, false, `expected ${code} to be non-retryable`);
            assert.strictEqual(result.code, code.toUpperCase());
        }
    });

    it('classifies malformed 200 responses as retryable', () => {
        const result = classifyScanFailure(200);
        assert.strictEqual(result.retryable, true);
        assert.strictEqual(result.code, 'INVALID_RESPONSE');
    });
});

describe('classifyReportFailure', () => {
    it('maps HTTP 404 to expired state', () => {
        const result = classifyReportFailure(404);
        assert.strictEqual(result.kind, 'expired');
    });

    it('maps network errors and HTTP 5xx to transient error state', () => {
        assert.strictEqual(classifyReportFailure(null).kind, 'error');
        assert.strictEqual(classifyReportFailure(500).kind, 'error');
        assert.strictEqual(classifyReportFailure(502).kind, 'error');
        assert.strictEqual(classifyReportFailure(503).kind, 'error');
    });
});

describe('SCAN_STEP_SCHEDULE', () => {
    it('covers all four stages in ascending delay order', () => {
        assert.deepStrictEqual(
            SCAN_STEP_SCHEDULE.map((s) => s.id),
            ['fetch', 'tech', 'audit', 'report'],
        );
        for (let i = 1; i < SCAN_STEP_SCHEDULE.length; i += 1) {
            assert.ok(
                SCAN_STEP_SCHEDULE[i].delayMs > SCAN_STEP_SCHEDULE[i - 1].delayMs,
                'step delays must strictly increase',
            );
        }
    });
});
