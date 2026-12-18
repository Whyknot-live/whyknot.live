import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { claimedMaker, makersFromClaims, sitesForMaker } from './maker-index';

const DAY = '2026-12-01T00:00:00.000Z';
const LATER = '2026-12-03T00:00:00.000Z';

function claim(overrides: Record<string, unknown> = {}) {
    return { makerHandle: 'ada', domain: 'ada.builds', method: 'dns', reviewedAt: DAY, ...overrides };
}

type Curated = { slug: string; name: string; bio: string; domain?: string; verified: boolean };
type Site = { slug: string; url: string };

function curated(overrides: Partial<Curated> = {}): Curated {
    return { slug: 'ada', name: 'Ada Lovelace', bio: 'Editor wrote this.', verified: false, ...overrides };
}

describe('maker pages from the store: an approved claim is proof of a maker', () => {
    test('a maker nobody curated but who verified a domain gets a page', () => {
        const makers = makersFromClaims<Curated>([], [claim()]);
        assert.equal(makers.length, 1);
        const maker = makers[0] as ReturnType<typeof claimedMaker>;
        assert.equal(maker.slug, 'ada');
        assert.equal(maker.domain, 'ada.builds');
        assert.equal(maker.verified, true);
        assert.equal(maker.verifiedAt.toISOString(), DAY);
    });

    test('a derived maker invents nothing: the name is the handle, the bio is the one ownership fact', () => {
        const maker = claimedMaker({
            makerHandle: 'Grace_H',
            domain: 'grace.dev',
            method: 'file',
            reviewedAt: new Date(DAY),
            badgeState: 'verified',
            lastPassAt: new Date(DAY),
        });
        assert.equal(maker.name, 'Grace_H');
        // The badge beside the name carries the verified state; the bio states ownership only,
        // so a claim-created page never says "verified" in badge, bio and domain line at once.
        assert.equal(maker.bio, 'Owner of grace.dev.');
        assert.equal(maker.editorMaintained, false);
        assert.equal(maker.claimStatus, 'claimed');
    });

    test('a curated maker keeps its editor name and bio; the claim only raises the badge', () => {
        const makers = makersFromClaims([curated()], [claim()]);
        assert.equal(makers.length, 1, 'the curated row is the page, not a second derived one');
        const maker = makers[0] as Curated;
        assert.equal(maker.name, 'Ada Lovelace');
        assert.equal(maker.bio, 'Editor wrote this.');
    });

    test('the handle matches case-insensitively, because a claim stores what was typed', () => {
        const makers = makersFromClaims([curated({ slug: 'ada' })], [claim({ makerHandle: 'ADA' })]);
        assert.equal(makers.length, 1);
        assert.equal((makers[0] as Curated).name, 'Ada Lovelace');
    });

    test('two approvals for one handle produce one maker, and the newest day wins', () => {
        const makers = makersFromClaims<Curated>(
            [],
            [claim({ reviewedAt: DAY, domain: 'ada.builds' }), claim({ reviewedAt: LATER, domain: 'ada.dev' })],
        );
        assert.equal(makers.length, 1);
        const maker = makers[0] as ReturnType<typeof claimedMaker>;
        assert.equal(maker.domain, 'ada.dev');
        assert.equal(maker.verifiedAt.toISOString(), LATER);
    });

    test('a malformed claim invents nothing', () => {
        const makers = makersFromClaims<Curated>(
            [],
            [
                claim({ makerHandle: 'not a handle' }),
                claim({ domain: 'nodot' }),
                claim({ method: 'carrier-pigeon' }),
                claim({ reviewedAt: 'not-a-date' }),
                null,
                42,
            ],
        );
        assert.deepEqual(makers, []);
    });

    test('no approved claims changes nothing and keeps object identity', () => {
        const ada = curated();
        assert.equal(makersFromClaims([ada], [])[0], ada);
        assert.equal(makersFromClaims([ada], null)[0], ada);
    });

    test('derived makers sort by name so a build is stable', () => {
        const makers = makersFromClaims<Curated>(
            [],
            [claim({ makerHandle: 'zoe', domain: 'zoe.dev' }), claim({ makerHandle: 'ada', domain: 'ada.builds' })],
        );
        assert.deepEqual(
            makers.map((maker) => maker.name),
            ['ada', 'zoe'],
        );
    });
});

describe('a maker owns the merged store rows whose host is their verified domain', () => {
    test('matches the published host, with www normalised away', () => {
        const sites: Site[] = [
            { slug: 'ada-site', url: 'https://ada.builds/some/path' },
            { slug: 'www-ada', url: 'https://www.ada.builds' },
            { slug: 'someone-else', url: 'https://other.dev' },
        ];
        const mine = sitesForMaker('ada.builds', sites);
        assert.deepEqual(
            mine.map((site) => site.slug),
            ['ada-site', 'www-ada'],
        );
    });

    test('a maker with no recorded domain owns nothing this function can prove', () => {
        assert.deepEqual(sitesForMaker(undefined, [{ slug: 'x', url: 'https://x.dev' }]), []);
        assert.deepEqual(sitesForMaker('', [{ slug: 'x', url: 'https://x.dev' }]), []);
    });

    test('a domain that is only a bare string still matches; a malformed one matches nothing', () => {
        const sites: Site[] = [{ slug: 'ada-site', url: 'https://ada.builds' }];
        assert.deepEqual(
            sitesForMaker('Ada.Builds', sites).map((site) => site.slug),
            ['ada-site'],
            'case and a trailing path must not hide the listing',
        );
        assert.deepEqual(sitesForMaker('nodot', sites), []);
    });
});
