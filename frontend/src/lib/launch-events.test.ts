import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    countdownParts,
    formatDayRange,
    isIn30dWindow,
    isScheduled,
    isUpcoming,
    launchDayBounds,
    liveOnly,
    rankedRecent,
    unansweredCount,
    weekKey,
    weeklyWinners,
} from './launch-events';

describe('weekKey', () => {
    it('maps a Monday to week 01 of its year', () => {
        assert.strictEqual(weekKey('2021-01-04T12:00:00Z'), '2021-W01');
    });

    it('maps Jan 1 (Friday) to the prior year W53', () => {
        assert.strictEqual(weekKey('2021-01-01T12:00:00Z'), '2020-W53');
        assert.strictEqual(weekKey('2020-12-31T12:00:00Z'), '2020-W53');
    });

    it('keeps the seed week together and accepts Date input', () => {
        assert.strictEqual(weekKey('2026-09-07T00:00:00Z'), weekKey('2026-09-09T00:00:00Z'));
        assert.strictEqual(weekKey(new Date('2021-01-04T12:00:00Z')), '2021-W01');
    });
});

describe('formatDayRange', () => {
    it('names both ends of a trailing week in one line', () => {
        assert.strictEqual(
            formatDayRange('2026-11-29T12:00:00Z', '2026-12-05T12:00:00Z'),
            '29 Nov \u2013 5 Dec',
        );
    });

    it('keeps both ends in UTC, so a page rendered in any timezone shows the board it counted', () => {
        // 23:30 UTC is already the next day in IST; the range must not slide.
        assert.strictEqual(
            formatDayRange('2026-12-01T23:30:00Z', '2026-12-02T23:30:00Z'),
            '1 Dec \u2013 2 Dec',
        );
    });
});

describe('countdownParts', () => {
    it('splits 1d 2h 3m 4s exactly', () => {
        const now = Date.UTC(2026, 8, 9, 12, 0, 0);
        const scheduled = now + 86400000 + 2 * 3600000 + 3 * 60000 + 4 * 1000;
        assert.deepStrictEqual(countdownParts(scheduled, now), { days: 1, hours: 2, mins: 3, secs: 4 });
    });

    it('clamps past dates to zeros', () => {
        const now = Date.UTC(2026, 8, 9, 12, 0, 0);
        assert.deepStrictEqual(countdownParts(now - 1000, now), { days: 0, hours: 0, mins: 0, secs: 0 });
        assert.deepStrictEqual(countdownParts(now, now), { days: 0, hours: 0, mins: 0, secs: 0 });
    });
});

describe('weeklyWinners', () => {
    const a = { slug: 'alpha', publishedAt: '2021-01-04T12:00:00Z', votes: 10, comments: 0 };
    const b = { slug: 'beta', publishedAt: '2021-01-04T12:00:00Z', votes: 100, comments: 0 };
    const c = { slug: 'gamma', publishedAt: '2021-01-11T12:00:00Z', votes: 5, comments: 0 };

    it('picks top velocity per ISO week', () => {
        const winners = weeklyWinners([a, b, c], '2021-01-20T00:00:00Z');
        assert.strictEqual(winners.size, 2);
        assert.strictEqual(winners.get('2021-W01')?.slug, 'beta');
        assert.strictEqual(winners.get('2021-W02')?.slug, 'gamma');
    });

    it('works without an explicit now (anchors to newest launch)', () => {
        const winners = weeklyWinners([a, b]);
        assert.strictEqual(winners.size, 1);
        assert.strictEqual(winners.get('2021-W01')?.slug, 'beta');
    });

    it('ignores scheduled rows entirely (live-only grouping and anchor)', () => {
        const schedSameWeek = { slug: 'sched', publishedAt: '2021-01-05T12:00:00Z', votes: 999, comments: 0, status: 'scheduled' };
        const schedFuture = { slug: 'future', publishedAt: '2021-01-18T12:00:00Z', votes: 999, comments: 0, status: 'scheduled' };
        const winners = weeklyWinners([a, b, c, schedSameWeek, schedFuture]);
        assert.strictEqual(winners.get('2021-W01')?.slug, 'beta', 'a scheduled row never wins its week');
        assert.strictEqual(winners.has('2021-W03'), false, 'a scheduled-only week creates no winner week');
    });
});

describe('rankedRecent', () => {
    const now = '2026-10-08T12:00:00Z';
    const mk = (slug: string, publishedAt: string) => ({ slug, publishedAt });

    it('keeps only launches inside the window, order preserved', () => {
        const input = [mk('old', '2026-09-01T00:00:00Z'), mk('new', '2026-10-07T00:00:00Z')];
        assert.deepStrictEqual(rankedRecent(input, 7, now).map((l) => l.slug), ['new']);
    });

    it('returns empty when nothing is recent — the caller falls back', () => {
        const input = [mk('old', '2026-09-01T00:00:00Z')];
        assert.deepStrictEqual(rankedRecent(input, 7, now), []);
    });
});

describe('launchDayBounds / liveOnly', () => {
    const liveOld = { slug: 'live-old', publishedAt: '2026-09-09T00:00:00Z', status: 'live' as const };
    const scheduledFuture = { slug: 'scheduled-future', publishedAt: '2027-01-05T00:00:00Z', status: 'scheduled' as const };

    it('anchors on the newest live launch, never on a scheduled one', () => {
        // Regression: a future slotDate used to become the board's "today",
        // hiding every real launch from Today/Week/Month.
        const { today, weekAgo } = launchDayBounds([liveOld, scheduledFuture]);
        assert.strictEqual(today, '2026-09-09');
        assert.strictEqual(weekAgo.toISOString(), '2026-09-02T00:00:00.000Z');
    });

    it('ignores scheduled entries even when they are the only future dates', () => {
        const { today } = launchDayBounds([scheduledFuture]);
        assert.strictEqual(today, '1970-01-01');
    });

    it('liveOnly drops scheduled entries and keeps order', () => {
        const kept = liveOnly([scheduledFuture, liveOld]);
        assert.deepStrictEqual(kept.map((l) => l.slug), ['live-old']);
        assert.strictEqual(isScheduled(scheduledFuture), true);
        assert.strictEqual(isScheduled(liveOld), false);
    });
});

describe('unansweredCount', () => {
    it('counts comments without makerReplyAt', () => {
        assert.strictEqual(
            unansweredCount([
                { makerReplyAt: '2026-09-09T10:00:00Z' },
                {},
                { makerReplyAt: null },
            ]),
            2,
        );
        assert.strictEqual(unansweredCount([]), 0);
    });
});

describe('isUpcoming / isIn30dWindow', () => {
    it('flags future schedules as upcoming', () => {
        const now = '2026-09-09T00:00:00Z';
        assert.strictEqual(isUpcoming({ publishedAt: '2026-09-10T00:00:00Z' }, now), true);
        assert.strictEqual(isUpcoming({ publishedAt: '2026-09-08T00:00:00Z' }, now), false);
        assert.strictEqual(
            isUpcoming(
                { publishedAt: '2026-09-08T00:00:00Z', scheduledAt: '2026-09-12T00:00:00Z' },
                now,
            ),
            true,
        );
    });

    it('keeps the trailing 30 days, past only', () => {
        const now = '2026-09-09T00:00:00Z';
        assert.strictEqual(isIn30dWindow('2026-09-08T00:00:00Z', now), true);
        assert.strictEqual(isIn30dWindow('2026-08-10T00:00:00Z', now), true);
        assert.strictEqual(isIn30dWindow('2026-08-09T00:00:00Z', now), false);
        assert.strictEqual(isIn30dWindow('2026-09-10T00:00:00Z', now), false);
    });
});

describe('launch-events velocity uses the published weights', () => {
    const day = '2021-01-04T12:00:00Z';

    // The failure this replaces: winners were picked on raw counts, so a week could be won by
    // unverified votes while /legal/methodology promised a verified vote is worth four times one.
    it('picks the verified week-winner when raw totals are equal', () => {
        const proven = { slug: 'proven', publishedAt: day, votes: 20, comments: 0, votesBySource: { verified: 20 } };
        const loose = { slug: 'loose', publishedAt: day, votes: 20, comments: 0, votesBySource: { unverified: 20 } };
        const winners = weeklyWinners([loose, proven], '2021-01-20T00:00:00Z');
        assert.strictEqual(winners.get('2021-W01')?.slug, 'proven');
    });

    // Negative control: a store row that predates the tally still ranks on its stored count at full
    // weight, so an empty breakdown does not zero a week.
    it('falls back to the stored count when the row has no tally', () => {
        const plain = { slug: 'plain', publishedAt: day, votes: 30, comments: 0 };
        const small = { slug: 'small', publishedAt: day, votes: 10, comments: 0, votesBySource: { unverified: 10 } };
        const winners = weeklyWinners([small, plain], '2021-01-20T00:00:00Z');
        assert.strictEqual(winners.get('2021-W01')?.slug, 'plain');
    });
});
