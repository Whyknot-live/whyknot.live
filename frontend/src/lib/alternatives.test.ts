import { describe, it } from 'node:test';
import assert from 'node:assert';
import { alternativeSites, stackHref, type AlternativeCandidate } from './alternatives';
import { sitesForStack, stackTerms } from './stack-terms';
import { slugify } from './slug';

function peer(overrides: Partial<AlternativeCandidate> & { slug: string }): AlternativeCandidate {
    return {
        name: overrides.slug,
        score: 50,
        category: 'Productivity',
        stack: [],
        ...overrides,
    };
}

const subject = peer({ slug: 'subject', score: 80, stack: ['Next.js', 'Vercel'] });

describe('alternativeSites', () => {
    it('never returns the subject itself', () => {
        const library = [subject, peer({ slug: 'peer', stack: ['Next.js'] })];
        assert.deepStrictEqual(
            alternativeSites(library, subject, 5).map((r) => r.site.slug),
            ['peer'],
        );
    });

    it('ranks a site sharing two tools above one sharing one', () => {
        const library = [
            subject,
            peer({ slug: 'one-shared', stack: ['Next.js', 'Sentry'] }),
            peer({ slug: 'two-shared', stack: ['Next.js', 'Vercel'] }),
        ];
        assert.deepStrictEqual(
            alternativeSites(library, subject, 2).map((r) => r.site.slug),
            ['two-shared', 'one-shared'],
        );
    });

    it('prefers the same category when the overlap is equal', () => {
        const library = [
            subject,
            peer({ slug: 'elsewhere', stack: ['Next.js'], category: 'Commerce' }),
            peer({ slug: 'same-category', stack: ['Next.js'], category: 'Productivity' }),
        ];
        assert.deepStrictEqual(
            alternativeSites(library, subject, 2).map((r) => r.site.slug),
            ['same-category', 'elsewhere'],
        );
    });

    it('ignores score entirely: equal overlap and category fall straight to slug (FSA reciprocity ruling)', () => {
        const library = [
            subject,
            peer({ slug: 'lower', stack: ['Next.js'], score: 40 }),
            peer({ slug: 'higher', stack: ['Next.js'], score: 90 }),
        ];
        assert.deepStrictEqual(
            alternativeSites(library, subject, 2).map((r) => r.site.slug),
            ['higher', 'lower'],
        );
        // Inverting every score changes nothing: the edge rule has no score input.
        const inverted = library.map((s) => ({ ...s, score: 100 - s.score }));
        assert.deepStrictEqual(
            alternativeSites(inverted, inverted[0], 2).map((r) => r.site.slug),
            ['higher', 'lower'],
        );
    });

    it('breaks a complete tie by slug, so two renders cannot disagree', () => {
        const library = [
            subject,
            peer({ slug: 'bbb', stack: ['Next.js'], score: 70 }),
            peer({ slug: 'aaa', stack: ['Next.js'], score: 70 }),
        ];
        assert.deepStrictEqual(
            alternativeSites(library, subject, 2).map((r) => r.site.slug),
            ['aaa', 'bbb'],
        );
    });

    it('still returns peers when nothing shares a tool, rather than an empty block', () => {
        const library = [
            subject,
            peer({ slug: 'alpha', stack: ['Astro'], category: 'Commerce', score: 20 }),
            peer({ slug: 'beta', stack: [], category: 'Productivity', score: 60 }),
        ];
        // Zero overlap everywhere: the same category leads, then the higher score.
        assert.deepStrictEqual(
            alternativeSites(library, subject, 2).map((r) => r.site.slug),
            ['beta', 'alpha'],
        );
        // The fallback is visible in the row, not hidden behind a comparison label.
        assert.deepStrictEqual(alternativeSites(library, subject, 1)[0].shared, []);
    });

    it('returns nothing when the library holds only the subject', () => {
        assert.deepStrictEqual(alternativeSites([subject], subject, 3), []);
    });

    it('returns nothing when asked for nothing', () => {
        assert.deepStrictEqual(alternativeSites([subject, peer({ slug: 'x' })], subject, 0), []);
    });

    it('the count seeds the union: reverse edges can grow the list past it, and only those', () => {
        // Symmetric fixture: every peer's own top-3 is peer-0..2 by slug, and 'subject'
        // sorts after every 'peer-*', so no reverse edge reaches the subject: exactly 3.
        const library = [
            subject,
            ...Array.from({ length: 9 }, (_, i) => peer({ slug: `peer-${i}`, stack: ['Next.js'] })),
        ];
        assert.deepStrictEqual(
            alternativeSites(library, subject, 3).map((r) => r.site.slug),
            ['peer-0', 'peer-1', 'peer-2'],
        );
    });

    it('unions reverse top-3 edges: a peer outside the subject top-3 still lists back (reciprocity)', () => {
        // hub's top-3 by slug among equal peers is p1,p2,p3; p4 is outside it, but hub is
        // inside p4's own top-3 (slug 'hub' sorts first), so p4 joins hub's displayed list.
        const hub = peer({ slug: 'hub', score: 10, stack: ['X', 'Y', 'Z'] });
        const library = [
            hub,
            peer({ slug: 'p1', score: 90, stack: ['X'] }),
            peer({ slug: 'p2', score: 90, stack: ['X'] }),
            peer({ slug: 'p3', score: 90, stack: ['X'] }),
            peer({ slug: 'p4', score: 50, stack: ['X'] }),
        ];
        assert.deepStrictEqual(
            alternativeSites(library, hub, 3).map((r) => r.site.slug),
            ['p1', 'p2', 'p3', 'p4'],
        );
    });

    it('matches tools case-insensitively, because detection output is not normalised', () => {
        const library = [subject, peer({ slug: 'lowercase', stack: ['next.js', 'vercel'] })];
        const [row] = alternativeSites(library, subject, 1);
        assert.deepStrictEqual(row.site.slug, 'lowercase');
        // The row keeps the subject's spelling, so the copy matches the rest of the page.
        assert.deepStrictEqual(row.shared, ['Next.js', 'Vercel']);
    });

    it('reports sameCategory only when both sides name a category', () => {
        const noCategory = peer({ slug: 'none', category: null, stack: ['Next.js'] });
        const [row] = alternativeSites(
            [peer({ slug: 'subject', category: null, stack: ['Next.js'] }), noCategory],
            peer({ slug: 'subject', category: null, stack: ['Next.js'] }),
            1,
        );
        assert.strictEqual(row.sameCategory, false);
    });

    it('treats a missing stack as an empty one', () => {
        const bare = { slug: 'bare', name: 'Bare', score: 10 } as AlternativeCandidate;
        assert.strictEqual(alternativeSites([bare, peer({ slug: 'other' })], bare, 1).length, 1);
    });
});

describe('reciprocity: displayed alternatives link both ways (decider ruling A)', () => {
    // Varied stacks/scores/categories where the old score-tiebreak top-3 was asymmetric:
    // a high-score peer could crowd the subject out of another peer's top 3.
    const library: AlternativeCandidate[] = [
        peer({ slug: 'hub', score: 10, stack: ['X', 'Y', 'Z'] }),
        peer({ slug: 'p1', score: 90, stack: ['X'] }),
        peer({ slug: 'p2', score: 85, stack: ['X', 'Y'] }),
        peer({ slug: 'p3', score: 95, stack: ['X'], category: 'Commerce' }),
        peer({ slug: 'p4', score: 50, stack: ['X'] }),
        peer({ slug: 'solo', score: 99, stack: ['Remix'] }),
        peer({ slug: 'pair', score: 30, stack: ['Y'], category: 'Commerce' }),
    ];
    const displayed = (site: AlternativeCandidate) =>
        new Set(alternativeSites(library, site, 3).map((r) => r.site.slug));

    it('every displayed A→B edge has the B→A return edge, for every site', () => {
        for (const a of library) {
            for (const bSlug of displayed(a)) {
                const b = library.find((s) => s.slug === bSlug)!;
                assert.ok(
                    displayed(b).has(a.slug),
                    `${a.slug} displays ${bSlug}, but ${bSlug} does not display ${a.slug} back`,
                );
            }
        }
    });

    it('score changes alone never change the displayed edge set', () => {
        const rescaled = library.map((s, i) => ({ ...s, score: (i * 37) % 101 }));
        for (const a of library) {
            const before = alternativeSites(library, a, 3).map((r) => r.site.slug);
            const after = alternativeSites(
                rescaled,
                rescaled.find((s) => s.slug === a.slug)!,
                3,
            ).map((r) => r.site.slug);
            assert.deepStrictEqual(after, before, `${a.slug} edge set moved with scores`);
        }
    });
});

describe('stack links agree in both directions', () => {
    // The acceptance line in docs/roadmap/features/alternatives-graph.md: bidirectional links
    // verified by test, no orphans. The profile emits stackHref(tech); the stack page's membership
    // is `site.stack.some((t) => slugify(t) === slug)` (content.ts:240-242, sitesForStack). Both
    // sides derive from slugify, so this walks the pair the way the two pages do.
    // Typed with a required `stack`, the way `FlatSite` reaches the pages: `stack-terms.ts` reads
    // `site.stack` directly, so a fixture with an optional stack would not be the shape under test.
    const library: Array<AlternativeCandidate & { stack: readonly string[] }> = [
        { slug: 'alpha', name: 'Alpha', score: 50, category: 'Productivity', stack: ['Next.js', 'Vercel'] },
        { slug: 'beta', name: 'Beta', score: 50, category: 'Productivity', stack: ['Next.js', 'Sentry'] },
        { slug: 'gamma', name: 'Gamma', score: 50, category: 'Productivity', stack: ['Astro'] },
        { slug: 'delta', name: 'Delta', score: 50, category: 'Productivity', stack: [] },
    ];

    // The real functions the pages call, not a copy of their rule: stack-terms.ts is Astro-free
    // precisely so this file can load it.
    function stackMembers(slug: string): string[] {
        return sitesForStack(library, slug).map((site) => site.slug);
    }

    it('every tool on a profile resolves to a stack page that lists that profile', () => {
        for (const site of library) {
            for (const tech of site.stack ?? []) {
                const slug = stackHref(tech).replace('/stack/', '');
                const members = stackMembers(slug);
                assert.ok(
                    members.includes(site.slug),
                    `${site.slug} links ${stackHref(tech)} but that page lists ${members.join(', ') || 'nobody'}`,
                );
            }
        }
    });

    it('every stack term has at least one site, so no tool page is an orphan', () => {
        const terms = stackTerms(library);
        assert.ok(terms.length > 0, 'the fixture should produce stack terms');
        for (const term of terms) {
            assert.ok(stackMembers(term.slug).length > 0, `/stack/${term.slug} exists with no sites`);
        }
        // Sites with no stack contribute no terms, so they can never create an empty page.
        assert.ok(!terms.some((term) => term.slug === ''));
    });

    it('slugifies the tech, so a hand-typed slug cannot drift from the page', () => {
        // The negative control for this guard: a profile that wrote "/stack/Next.js" would 404.
        assert.strictEqual(stackHref('Next.js'), '/stack/next-js');
        assert.strictEqual(stackHref('  Next.js  '), '/stack/next-js');
        assert.strictEqual(stackHref('Next.js'), `/stack/${slugify('Next.js')}`);
    });
});
