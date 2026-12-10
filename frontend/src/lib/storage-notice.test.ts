/**
 * The storage notice shows once, then stays out of the way (Jay, 5 Dec 2026).
 * A board has to open on its headline, so the bar may not wait for a click.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { NOTICE_KEY, takeFirstNoticeShow, type NoticeStorage } from './storage-notice';

function storage(initial: Record<string, string> = {}): NoticeStorage & { data: Record<string, string> } {
    const data = { ...initial };
    return {
        data,
        getItem: (key) => (key in data ? data[key] : null),
        setItem: (key, value) => {
            data[key] = value;
        },
    };
}

describe('the storage notice', () => {
    it('is due on the first visit and records that it was shown', () => {
        const store = storage();
        assert.strictEqual(takeFirstNoticeShow(store), true);
        assert.strictEqual(store.data[NOTICE_KEY], 'true');
    });

    it('never comes back on a later visit, even when nobody clicked Dismiss', () => {
        const store = storage();
        takeFirstNoticeShow(store);
        assert.strictEqual(takeFirstNoticeShow(store), false, 'second visit is quiet');
        assert.strictEqual(takeFirstNoticeShow(store), false, 'and every visit after it');
    });

    it('still shows the notice when the browser refuses storage', () => {
        const refusing: NoticeStorage = {
            getItem: () => {
                throw new Error('storage disabled');
            },
            setItem: () => {
                throw new Error('storage disabled');
            },
        };
        assert.strictEqual(takeFirstNoticeShow(refusing), true);
        assert.strictEqual(takeFirstNoticeShow(null), true);
    });
});
