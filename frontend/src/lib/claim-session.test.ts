import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    CLAIM_RESUME_STORAGE_KEY,
    clearClaimResumeToken,
    normalizeMakerHandle,
    readClaimQueryParams,
    readClaimResumeToken,
    saveClaimResumeToken,
    type ClaimStorage,
} from './claim-session';

function fakeStorage(): ClaimStorage & { map: Map<string, string> } {
    const map = new Map<string, string>();
    return {
        map,
        getItem: (key: string) => map.get(key) ?? null,
        setItem: (key: string, value: string) => {
            map.set(key, value);
        },
        removeItem: (key: string) => {
            map.delete(key);
        },
    };
}

describe('normalizeMakerHandle', () => {
    it('strips a single leading @ and trims whitespace', () => {
        assert.strictEqual(normalizeMakerHandle('@ada'), 'ada');
        assert.strictEqual(normalizeMakerHandle('  @ada_dev  '), 'ada_dev');
        assert.strictEqual(normalizeMakerHandle('ada'), 'ada');
        assert.strictEqual(normalizeMakerHandle(''), '');
    });
});

describe('claim resume storage', () => {
    it('saves, reads, and clears the resume token', () => {
        const storage = fakeStorage();
        assert.strictEqual(readClaimResumeToken(storage), null);

        saveClaimResumeToken('jwt-token-1', storage);
        assert.strictEqual(storage.map.get(CLAIM_RESUME_STORAGE_KEY), 'jwt-token-1');
        assert.strictEqual(readClaimResumeToken(storage), 'jwt-token-1');

        clearClaimResumeToken(storage);
        assert.strictEqual(readClaimResumeToken(storage), null);
    });

    it('survives broken or missing storage without throwing', () => {
        const broken: ClaimStorage = {
            getItem: () => {
                throw new Error('blocked');
            },
            setItem: () => {
                throw new Error('quota');
            },
            removeItem: () => {
                throw new Error('blocked');
            },
        };
        assert.doesNotThrow(() => saveClaimResumeToken('jwt-1', broken));
        assert.strictEqual(readClaimResumeToken(broken), null);
        assert.doesNotThrow(() => clearClaimResumeToken(broken));
        assert.doesNotThrow(() => saveClaimResumeToken('jwt-1', null));
        assert.strictEqual(readClaimResumeToken(null), null);
        assert.doesNotThrow(() => clearClaimResumeToken(null));
    });
});

describe('readClaimQueryParams', () => {
    it('reads and normalizes handle and resume query params', () => {
        assert.deepStrictEqual(readClaimQueryParams('?handle=@ada'), {
            handle: 'ada',
            resume: '',
        });
        assert.deepStrictEqual(readClaimQueryParams('?resume=abc.def.ghi'), {
            handle: '',
            resume: 'abc.def.ghi',
        });
        assert.deepStrictEqual(readClaimQueryParams('?handle=ada&resume=tok123'), {
            handle: 'ada',
            resume: 'tok123',
        });
    });
});
