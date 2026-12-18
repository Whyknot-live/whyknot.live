import { describe, it } from 'node:test';
import assert from 'node:assert';
import { classifyUrlFailure } from './inspector-url';

describe('classifyUrlFailure', () => {
    it('reports HTTP 404 from the target page instead of collapsing to CORS', () => {
        const result = classifyUrlFailure('acme.dev', { ok: false, status: 404 }, { ok: false, status: 404 });
        assert.strictEqual(result.kind, 'http');
        assert.match(result.message, /HTTP 404/);
        assert.match(result.message, /acme\.dev/);
        assert.doesNotMatch(result.message, /Access-Control-Allow-Origin/);
    });

    it('reports HTTP 500 when the page returns a server error', () => {
        const result = classifyUrlFailure('acme.dev', { ok: false, status: 500 }, { ok: false });
        assert.strictEqual(result.kind, 'http');
        assert.match(result.message, /HTTP 500/);
    });

    it('reports timeout when either request aborts after 8 seconds', () => {
        const result = classifyUrlFailure('acme.dev', { ok: false, timedOut: true }, { ok: false });
        assert.strictEqual(result.kind, 'timeout');
        assert.match(result.message, /8 seconds/);
    });

    it('reports HTTP status from /llms.txt when the page failed without status or timeout', () => {
        const result = classifyUrlFailure('acme.dev', { ok: false }, { ok: false, status: 503 });
        assert.strictEqual(result.kind, 'http');
        assert.match(result.message, /HTTP 503/);
        assert.match(result.message, /\/llms\.txt/);
    });

    it('reports cross-origin block when neither request returned an HTTP status or timed out', () => {
        const result = classifyUrlFailure('acme.dev', { ok: false }, { ok: false });
        assert.strictEqual(result.kind, 'cors');
        assert.match(result.message, /cross-origin permission/);
        assert.match(result.message, /acme\.dev/);
    });
});
