import { describe, it } from 'node:test';
import assert from 'node:assert';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, pageWindow, sortPublicLaunches, toPublicLaunch } from '../utils/catalog';
// Read at run time so the clamp test names the value it is proving, and a missing export is one
// named failure rather than a load error that hides the rest of this file.
const catalogModule = await import('../utils/catalog');
const MAX_OFFSET = (catalogModule as unknown as { MAX_OFFSET?: number }).MAX_OFFSET ?? 10_000;

const approved = {
    slug: 'arcade-atlas',
    name: 'Arcade Atlas',
    tagline: 'A map of every arcade still standing',
    url: 'https://arcade.example',
    topics: ['maps', 'games'],
    makerHandle: 'jo',
    status: 'approved',
    slotDate: '2026-12-01',
    createdAt: new Date('2026-11-30T10:00:00Z'),
    reviewReason: 'internal note that must never leave the admin surface',
    reviewedAt: new Date('2026-11-30T11:00:00Z'),
};

describe('toPublicLaunch', () => {
    it('projects an approved submission', () => {
        const launch = toPublicLaunch(approved);
        assert.ok(launch);
        assert.strictEqual(launch.slug, 'arcade-atlas');
        assert.strictEqual(launch.slotDate, '2026-12-01');
        assert.deepStrictEqual(launch.topics, ['maps', 'games']);
        assert.strictEqual(launch.publishedAt, '2026-11-30T10:00:00.000Z');
    });

    // Negative control: the catalog is the public boundary, so admin-only fields must not survive.
    it('never carries a review reason or a reviewer date', () => {
        const launch = toPublicLaunch(approved);
        assert.ok(launch);
        const keys = Object.keys(launch);
        assert.deepStrictEqual(keys.sort(), [
            'comments',
            'makerHandle',
            'name',
            'publishedAt',
            'slotDate',
            'slug',
            'tagline',
            'topics',
            'url',
            'votes',
            'votesBySource',
        ]);
        assert.strictEqual((launch as unknown as Record<string, unknown>).reviewReason, undefined);
    });

    // The counts are the vote route's own record, so they travel with the launch; the board ranks
    // on them. A submitter's copy is not a count, and neither is a negative one.
    it('carries the recorded counts and the per-source tally', () => {
        const launch = toPublicLaunch({
            ...approved,
            votes: 7,
            comments: 2,
            votesBySource: { verified: 5, unverified: 2 },
        });
        assert.ok(launch);
        assert.strictEqual(launch.votes, 7);
        assert.strictEqual(launch.comments, 2);
        assert.deepStrictEqual(launch.votesBySource, { verified: 5, unverified: 2 });
    });

    it('reads no count from a row that has none, and drops a source it cannot price', () => {
        const launch = toPublicLaunch({
            ...approved,
            votes: -3,
            comments: '12',
            votesBySource: { verified: -1, unverified: 4, anonymous: 9 },
        });
        assert.ok(launch);
        assert.strictEqual(launch.votes, 0);
        assert.strictEqual(launch.comments, 0);
        assert.deepStrictEqual(launch.votesBySource, { verified: 0, unverified: 4 });
        assert.deepStrictEqual(toPublicLaunch({ ...approved })?.votesBySource, null);
    });

    // Negative controls: every other review state stays off the public catalog.
    it('refuses a queued, rejected or changes-requested submission', () => {
        for (const status of ['queued', 'rejected', 'changes_requested', 'published', '']) {
            assert.strictEqual(toPublicLaunch({ ...approved, status }), null, status);
        }
        assert.strictEqual(toPublicLaunch({ ...approved, status: undefined }), null);
    });

    it('refuses a half-written submission instead of rendering it', () => {
        assert.strictEqual(toPublicLaunch({ ...approved, slug: '' }), null);
        assert.strictEqual(toPublicLaunch({ ...approved, name: '   ' }), null);
        assert.strictEqual(toPublicLaunch({ ...approved, tagline: undefined }), null);
        assert.strictEqual(toPublicLaunch(null), null);
    });

    it('drops non-string topics and an absent maker handle', () => {
        const launch = toPublicLaunch({ ...approved, topics: ['maps', 7, null, 'games'], makerHandle: undefined });
        assert.ok(launch);
        assert.deepStrictEqual(launch.topics, ['maps', 'games']);
        assert.strictEqual(launch.makerHandle, null);
    });

    it('survives an unreadable createdAt', () => {
        const launch = toPublicLaunch({ ...approved, createdAt: 'not a date' });
        assert.ok(launch);
        assert.strictEqual(launch.publishedAt, null);
    });
});

describe('sortPublicLaunches', () => {
    it('puts the newest launch day first and breaks ties by name', () => {
        const sorted = sortPublicLaunches(
            [
                { ...approved, slug: 'b', name: 'Beta', slotDate: '2026-11-01' },
                { ...approved, slug: 'a', name: 'Alpha', slotDate: '2026-12-01' },
                { ...approved, slug: 'c', name: 'Aardvark', slotDate: '2026-11-01' },
            ].map((doc) => toPublicLaunch(doc)!),
        );
        assert.deepStrictEqual(
            sorted.map((launch) => launch.slug),
            ['a', 'c', 'b'],
        );
    });

    it('does not mutate its input', () => {
        const input = [
            toPublicLaunch({ ...approved, slug: 'x' })!,
            toPublicLaunch({ ...approved, slug: 'y', slotDate: '2026-12-09' })!,
        ];
        const before = input.map((launch) => launch.slug);
        sortPublicLaunches(input);
        assert.deepStrictEqual(
            input.map((launch) => launch.slug),
            before,
        );
    });
});

describe('pageWindow', () => {
    it('defaults to one page', () => {
        assert.deepStrictEqual(pageWindow(null, null), { limit: DEFAULT_PAGE_SIZE, offset: 0 });
    });

    it('clamps a page size the client asks for', () => {
        assert.deepStrictEqual(pageWindow('500', null), { limit: MAX_PAGE_SIZE, offset: 0 });
        assert.deepStrictEqual(pageWindow('0', null), { limit: DEFAULT_PAGE_SIZE, offset: 0 });
        assert.deepStrictEqual(pageWindow('-4', null), { limit: DEFAULT_PAGE_SIZE, offset: 0 });
        assert.deepStrictEqual(pageWindow('abc', null), { limit: DEFAULT_PAGE_SIZE, offset: 0 });
    });

    it('refuses a negative offset', () => {
        assert.deepStrictEqual(pageWindow('10', '-5'), { limit: 10, offset: 0 });
        assert.deepStrictEqual(pageWindow('10', '20'), { limit: 10, offset: 20 });
    });

    // The offset is untrusted too: a huge one forces a near-full scan on the server.
    it('clamps an offset the client asks for', () => {
        assert.deepStrictEqual(pageWindow('10', '999999999'), { limit: 10, offset: MAX_OFFSET });
        assert.deepStrictEqual(pageWindow('10', 'abc'), { limit: 10, offset: 0 });
    });
});
