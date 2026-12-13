import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    VERIFIED_CLAIMS_DEFAULT,
    VERIFIED_CLAIMS_MAX,
    clampVerifiedClaimsLimit,
    verifiedClaimRow,
} from '../routes/claim';

const claim = {
    makerHandle: 'ada',
    domain: 'ada.builds',
    method: 'dns' as const,
    reviewedAt: new Date('2026-12-01T00:00:00.000Z'),
};

/** A whole stored document, private fields included: what the public read must never hand back. */
const stored = {
    ...claim,
    ownerEmail: 'ada@example.com',
    token: 'secret-claim-token',
    status: 'approved' as const,
    checkLog: [{ at: new Date('2026-11-30T00:00:00.000Z'), ok: true, detail: 'txt record matched' }],
};

test('verifiedClaimRow keeps the public fields (incl. recheck badge state) and nothing private', () => {
    const row = verifiedClaimRow(stored);
    assert.ok(row);
    assert.deepEqual(Object.keys(row).sort(), [
        'badgeState',
        'domain',
        'lastPassAt',
        'makerHandle',
        'method',
        'reviewedAt',
    ]);
    const wire = JSON.stringify(row);
    assert.ok(!wire.includes('ada@example.com'));
    assert.ok(!wire.includes('secret-claim-token'));
    assert.ok(!wire.includes('checkLog'));
    assert.equal(row.makerHandle, 'ada');
    assert.equal(row.domain, 'ada.builds');
    assert.equal(row.method, 'dns');
    assert.equal(row.reviewedAt.toISOString(), '2026-12-01T00:00:00.000Z');
    // Pre-recheck row: lastPassAt falls back to the approval day, within the 90-day window.
    assert.equal(row.badgeState, 'verified');
    assert.equal(row.lastPassAt.toISOString(), '2026-12-01T00:00:00.000Z');
});

test('verifiedClaimRow refuses a row with no approval day rather than inventing one', () => {
    const row = verifiedClaimRow({ ...claim, reviewedAt: undefined as unknown as Date });
    assert.equal(row, null);
});

test('a missing or non-numeric limit falls back to the default', () => {
    assert.equal(clampVerifiedClaimsLimit(undefined), VERIFIED_CLAIMS_DEFAULT);
    assert.equal(clampVerifiedClaimsLimit('many'), VERIFIED_CLAIMS_DEFAULT);
    assert.equal(clampVerifiedClaimsLimit(''), VERIFIED_CLAIMS_DEFAULT);
});

test('a limit can never widen past the cap, and never drops below one', () => {
    assert.equal(clampVerifiedClaimsLimit(String(VERIFIED_CLAIMS_MAX + 5000)), VERIFIED_CLAIMS_MAX);
    assert.equal(clampVerifiedClaimsLimit('0'), 1);
    assert.equal(clampVerifiedClaimsLimit('-12'), 1);
    assert.equal(clampVerifiedClaimsLimit('42'), 42);
});

test('the cap is a real bound, and the default sits inside it', () => {
    assert.ok(VERIFIED_CLAIMS_MAX > 0 && VERIFIED_CLAIMS_MAX <= 1000);
    assert.ok(VERIFIED_CLAIMS_DEFAULT > 0 && VERIFIED_CLAIMS_DEFAULT <= VERIFIED_CLAIMS_MAX);
    assert.equal(clampVerifiedClaimsLimit(String(VERIFIED_CLAIMS_MAX)), VERIFIED_CLAIMS_MAX);
    assert.equal(clampVerifiedClaimsLimit(undefined), VERIFIED_CLAIMS_DEFAULT);
});
