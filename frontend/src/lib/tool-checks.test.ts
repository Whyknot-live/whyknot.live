import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { summarise, type Check, type CheckState } from './tool-checks';

function check(state: CheckState, code = `CHECK_${state.toUpperCase()}`): Check {
    return { code, label: code, state, detail: `${state} detail` };
}

describe('summarise', () => {
    it('returns all zeros for an empty check list', () => {
        assert.deepEqual(summarise([]), { pass: 0, warn: 0, fail: 0 });
    });

    it('counts single-state lists accurately', () => {
        assert.deepEqual(summarise([check('pass'), check('pass')]), { pass: 2, warn: 0, fail: 0 });
        assert.deepEqual(summarise([check('warn')]), { pass: 0, warn: 1, fail: 0 });
        assert.deepEqual(summarise([check('fail'), check('fail'), check('fail')]), { pass: 0, warn: 0, fail: 3 });
    });

    it('tallies mixed pass, warn, and fail checks', () => {
        const checks: Check[] = [
            check('pass', 'TITLE'),
            check('warn', 'OG_IMAGE'),
            check('fail', 'H1_REQUIRED'),
            { code: 'CANONICAL', label: 'Canonical', state: 'pass', detail: 'ok', line: 12 },
            check('warn', 'DESCRIPTION'),
            check('fail', 'ROBOTS'),
        ];
        assert.deepEqual(summarise(checks), { pass: 2, warn: 2, fail: 2 });
    });
});
