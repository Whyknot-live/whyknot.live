import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    buildSupportContactUrl,
    isCheckoutInFlight,
    mapCheckoutError,
    resolveContactContext,
    resolveFailureContent,
    resolveSuccessContent,
    safeParseJson,
} from './checkout-helpers';

describe('isCheckoutInFlight', () => {
    it('returns true only for active checkout states', () => {
        assert.strictEqual(isCheckoutInFlight('idle'), false);
        assert.strictEqual(isCheckoutInFlight('error'), false);
        assert.strictEqual(isCheckoutInFlight('creating_order'), true);
        assert.strictEqual(isCheckoutInFlight('gateway_open'), true);
        assert.strictEqual(isCheckoutInFlight('verifying'), true);
    });
});

describe('safeParseJson', () => {
    it('parses valid JSON object responses', async () => {
        const res = new Response(JSON.stringify({ orderId: 'order_123' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        });
        const result = await safeParseJson(res);
        assert.strictEqual(result.ok, true);
        assert.strictEqual(result.data?.orderId, 'order_123');
    });

    it('handles 502 HTML responses without throwing', async () => {
        const res = new Response('<html><body>502 Bad Gateway</body></html>', {
            status: 502,
            headers: { 'Content-Type': 'text/html' },
        });
        const result = await safeParseJson(res);
        assert.strictEqual(result.ok, false);
        assert.strictEqual(result.data, null);
    });

    it('handles empty bodies safely', async () => {
        const res = new Response('', { status: 204 });
        const result = await safeParseJson(res);
        assert.strictEqual(result.ok, false);
        assert.strictEqual(result.data, null);
    });
});

describe('mapCheckoutError', () => {
    it('maps all known backend error codes to plain-language copy without exclamation marks', () => {
        const codes = [
            'payments_not_configured',
            'subscription_plan_not_configured',
            'invalid_request',
            'invalid_signature',
            'amount_mismatch',
            'server_error',
            'slot_taken',
            'slot_pending',
            'invalid_date',
        ];
        for (const code of codes) {
            const msg = mapCheckoutError(code);
            assert.ok(msg.length > 10);
            assert.ok(!msg.includes(code));
            assert.ok(!msg.includes('!'));
        }
    });

    it('maps 5xx status codes when error code is missing', () => {
        const msg = mapCheckoutError(null, 502);
        assert.ok(msg.includes('did not respond'));
        assert.ok(!msg.includes('!'));
    });
});

describe('support URL and contact context', () => {
    it('builds prefilled /contact URLs', () => {
        assert.strictEqual(
            buildSupportContactUrl({ topic: 'payment-verify', paymentId: 'pay_123', plan: 'pro' }),
            '/contact?topic=payment-verify&payment_id=pay_123&plan=pro'
        );
    });

    it('resolves payment-verify context with payment ID into mailto href', () => {
        const ctx = resolveContactContext(new URLSearchParams('topic=payment-verify&payment_id=pay_123&plan=verified'));
        assert.strictEqual(ctx.hasContext, true);
        assert.strictEqual(ctx.paymentId, 'pay_123');
        assert.ok(ctx.subject.includes('pay_123'));
        assert.ok(ctx.mailtoHref.startsWith('mailto:hello@whyknot.live?'));
        assert.ok(decodeURIComponent(ctx.mailtoHref).includes('pay_123'));
    });

    it('resolves pinned-week context', () => {
        const ctx = resolveContactContext(new URLSearchParams('topic=pinned-week'));
        assert.strictEqual(ctx.hasContext, true);
        assert.ok(ctx.subject.includes('Pinned Week'));
    });
});

describe('payment result hydration helpers', () => {
    it('returns plan-specific confirmation details for pro, verified, team, and sponsor', () => {
        assert.ok(resolveSuccessContent('pro').title.includes('Pro'));
        assert.ok(resolveSuccessContent('verified').title.includes('Verified'));
        assert.ok(resolveSuccessContent('team').title.includes('Team'));
        assert.ok(resolveSuccessContent('sponsor').title.includes('Sponsored'));
    });

    it('distinguishes cancelled, verify, and network failure reasons', () => {
        const cancelled = resolveFailureContent('cancelled', null, null);
        assert.strictEqual(cancelled.title, 'No charge made.');
        assert.strictEqual(cancelled.showPaymentId, false);

        const verify = resolveFailureContent('verify', 'pay_123', 'pro');
        assert.ok(verify.title.includes('Verification pending'));
        assert.ok(!verify.title.includes('No charge'));
        assert.strictEqual(verify.showPaymentId, true);
        assert.strictEqual(verify.paymentId, 'pay_123');
        assert.ok(verify.supportHref.includes('payment_id=pay_123'));

        const network = resolveFailureContent('network', 'pay_456', 'verified');
        assert.ok(network.title.includes('network error'));
        assert.strictEqual(network.paymentId, 'pay_456');
        assert.ok(network.supportHref.includes('topic=payment-verify'));
    });
});
