/**
 * Guard for the facts beside a launch title (Jay's screen fix, 5 Dec 2026).
 *
 * These are real assertions on a pure function, not a grep of page source: the
 * page passes whatever this returns, so if the shape here is wrong the capture
 * is wrong. The empty-value rule matters most - a fact row is only rendered
 * because it has something true to say.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { launchFacts, hasStory, plural } from './launch-facts';

const formatDate = (value: Date | string) => (value instanceof Date ? value : new Date(value)).toISOString().slice(0, 10);
const launch = { votes: 7, comments: 2, publishedAt: new Date('2026-11-28T00:00:00Z') };
const site = { slug: 'context-canvas', category: 'Design tools', score: 82 };

describe('launch facts', () => {
    it('lists the three facts every launch has', () => {
        const rows = launchFacts(launch, undefined, formatDate);
        assert.deepStrictEqual(
            rows.map((row) => row.label),
            ['Launched', 'Votes', 'Discussion'],
        );
        assert.strictEqual(rows[0].value, '2026-11-28');
        assert.strictEqual(rows[1].value, '7');
        assert.strictEqual(rows[2].value, '2 comments');
    });

    it('shows when a launch was submitted to the minute, because the earlier one wins a tie', () => {
        const rows = launchFacts({ ...launch, submittedAt: new Date('2026-11-20T09:05:00Z') }, undefined, formatDate);
        assert.strictEqual(rows[1].label, 'Submitted');
        assert.strictEqual(rows[1].value, 'Friday 20 November 2026, 09:05 UTC');
    });

    it('adds the score and its link only when there is an audited site', () => {
        const withSite = launchFacts(launch, site, formatDate);
        const score = withSite.find((row) => row.label === 'WhyKnot score');
        assert.ok(score, 'a launch with a site must show its score');
        assert.strictEqual(score.value, '82/100');
        assert.strictEqual(score.href, '/sites/context-canvas/');

        const withoutSite = launchFacts(launch, undefined, formatDate);
        assert.strictEqual(withoutSite.find((row) => row.label === 'WhyKnot score'), undefined);
    });

    it('never prints an empty or placeholder value', () => {
        for (const rows of [launchFacts(launch, site, formatDate), launchFacts({ ...launch, votes: 0, comments: 0 }, undefined, formatDate)]) {
            for (const row of rows) {
                assert.ok(row.value.trim().length > 0, `${row.label} has no value`);
                assert.ok(!/[-\u2014]\s*$/.test(row.value), `${row.label} ends in a dash instead of a fact`);
            }
        }
    });

    it('counts one of a thing in the singular', () => {
        assert.strictEqual(plural(1, 'time', 'times'), '1 time');
        assert.strictEqual(plural(2, 'time', 'times'), '2 times');
        const rows = launchFacts({ ...launch, votes: 1, comments: 1 }, undefined, formatDate);
        assert.strictEqual(rows[1].value, '1');
        assert.strictEqual(rows[2].value, '1 comment');
    });

    it('says a launch has no discussion yet instead of showing 0', () => {
        const rows = launchFacts({ ...launch, comments: 0 }, undefined, formatDate);
        assert.strictEqual(rows[2].value, 'No comments yet');
    });

    it('never publishes a per-launch traffic figure', () => {
        const rows = launchFacts(launch, site, formatDate);
        for (const row of rows) {
            assert.doesNotMatch(row.label, /view|traffic|visitor/i);
            assert.doesNotMatch(row.value, /view|traffic|visitor/i);
        }
    });
});

describe('a launch story', () => {
    it('is present only when the maker wrote something', () => {
        assert.strictEqual(hasStory({ makerStory: 'We built it in a weekend.' }), true);
        assert.strictEqual(hasStory({ makerStory: '   ' }), false);
        assert.strictEqual(hasStory({}), false);
        assert.strictEqual(hasStory({ makerStory: null }), false);
    });
});
