import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractCssRuleBlocks, readSource, stripAstroComments, stripCssComments } from './guard-helpers';
import {
    ALTERNATIVES_DERIVED_LABEL,
    ALTERNATIVES_METHOD_NOTE,
    alternativesHref,
    alternativesPageDescription,
    alternativesPageSubjects,
    alternativesPageTitle,
    derivedAlternatives,
    isIndexableSite,
    type DerivedAlternativeSite,
} from './alternatives-page';
import { buildSitemapPages, type SitemapInput } from './sitemap-pages';

// Fixture library. `subject` runs three tools; peers share 3/2/1 of them, one
// runs a tool nobody else runs, and the two scan rows pin the indexability gate.
function site(slug: string, stack: string[], overrides: Partial<DerivedAlternativeSite> = {}): DerivedAlternativeSite {
    return {
        slug,
        name: slug,
        score: 50,
        category: 'Productivity',
        stack,
        ...overrides,
    };
}

const subject = site('subject', ['Next.js', 'Vercel', 'Supabase'], { score: 80 });
const library: DerivedAlternativeSite[] = [
    subject,
    site('three-shared', ['Next.js', 'Vercel', 'Supabase'], { category: 'Commerce', score: 10 }),
    site('two-shared', ['Next.js', 'Vercel'], { category: 'Commerce', score: 60 }),
    site('one-same-cat', ['Next.js'], { score: 20 }),
    site('one-high', ['Next.js'], { category: 'Commerce', score: 90 }),
    site('one-low', ['Next.js'], { category: 'Commerce', score: 40 }),
    site('scan-unreviewed', ['Next.js'], { category: 'Commerce', score: 50, origin: 'scan', reviewed: false }),
    site('scan-reviewed', ['Vercel'], { category: 'Commerce', score: 30, origin: 'scan', reviewed: true }),
    site('solitary', ['Remix'], { category: 'Commerce', score: 70 }),
    // Slug tie-break pair: equal shared count (1), category and score (40) to
    // `one-low`, so only the final slug-asc step orders them (tie-a before tie-b).
    site('tie-a', ['Next.js'], { category: 'Commerce', score: 40 }),
    site('tie-b', ['Next.js'], { category: 'Commerce', score: 40 }),
    // Subject's own category (default), a tool nobody else runs, highest score:
    // same-category alone must not make it a derived alternative.
    site('zero-same-cat', ['Astro'], { score: 99 }),
];

describe('derivedAlternatives (the full /alternatives/<slug> relation)', () => {
    it('ranks by shared-tool count desc, then same category, then slug (no score — reciprocity ruling)', () => {
        // The derived order in alternatives.ts, reused so the page agrees with the
        // profile block: shared desc, same category first, slug asc. Score never
        // orders edges (decider ruling A), so the one-shared group is pure slug asc.
        assert.deepStrictEqual(
            derivedAlternatives(library, subject).map((r) => r.site.slug),
            [
                'three-shared',
                'two-shared',
                'one-same-cat',
                'one-high',
                'one-low',
                'scan-reviewed',
                'scan-unreviewed',
                'tie-a',
                'tie-b',
            ],
        );
    });

    it('is the full list, not the profile top-3 truncation', () => {
        const rows = derivedAlternatives(library, subject);
        assert.strictEqual(rows.length, 9);
        assert.ok(rows.length > 3, 'a full list must not stop at the profile cap of 3');
    });

    it('excludes the subject itself and every peer sharing no tool, even in the same category', () => {
        const slugs = derivedAlternatives(library, subject).map((r) => r.site.slug);
        assert.ok(!slugs.includes('subject'));
        assert.ok(!slugs.includes('solitary'));
        assert.ok(
            !slugs.includes('zero-same-cat'),
            'zero-same-cat shares the subject category and scores 99, but no tool, so it is excluded',
        );
    });

    it('reports the shared tools in the subject spelling, as the profile block does', () => {
        const [first] = derivedAlternatives(library, subject);
        assert.deepStrictEqual(first.shared, ['Next.js', 'Vercel', 'Supabase']);
        const two = derivedAlternatives(library, subject).find((r) => r.site.slug === 'two-shared');
        assert.deepStrictEqual(two?.shared, ['Next.js', 'Vercel']);
    });

    it('is reciprocal at relation level: A lists B iff B lists A, over the whole fixture library', () => {
        for (const a of library) {
            const aSlugs = new Set(derivedAlternatives(library, a).map((r) => r.site.slug));
            for (const b of library) {
                if (a.slug === b.slug) continue;
                const bRow = derivedAlternatives(library, b).find((r) => r.site.slug === a.slug);
                assert.strictEqual(aSlugs.has(b.slug), Boolean(bRow), `${a.slug} listing ${b.slug} must reciprocate`);
                if (bRow) {
                    const aRow = derivedAlternatives(library, a).find((r) => r.site.slug === b.slug);
                    assert.strictEqual(
                        aRow?.shared.length,
                        bRow.shared.length,
                        `${a.slug}/${b.slug} shared counts must agree`,
                    );
                }
            }
        }
    });
});

describe('alternativesPageSubjects (which slugs get a page)', () => {
    it('gives a page only to an indexable site with at least one derived alternative (exact subject set)', () => {
        const slugs = alternativesPageSubjects(library).map((s) => s.slug);
        // Exact sorted set: scan-reviewed present (reviewed scan is indexable),
        // solitary + zero-same-cat absent (no derived alternative) and
        // scan-unreviewed absent (noindex profile), no duplicates by construction.
        assert.deepStrictEqual([...slugs].sort(), [
            'one-high',
            'one-low',
            'one-same-cat',
            'scan-reviewed',
            'subject',
            'three-shared',
            'tie-a',
            'tie-b',
            'two-shared',
        ]);
    });

    it('gives no page at all when no site shares a tool with any other', () => {
        const lonely = [site('a', ['Astro']), site('b', ['Remix']), site('c', [])];
        assert.deepStrictEqual(alternativesPageSubjects(lonely), []);
    });

    it('mirrors the profile/sitemap indexability rule exactly', () => {
        // sites/[slug].astro:52 and sitemap-pages.ts:86: scan + not reviewed.
        assert.strictEqual(isIndexableSite(site('e', [], { origin: 'editor' })), true);
        assert.strictEqual(isIndexableSite(site('n', [])), true);
        assert.strictEqual(isIndexableSite(site('r', [], { origin: 'scan', reviewed: true })), true);
        assert.strictEqual(isIndexableSite(site('u', [], { origin: 'scan', reviewed: false })), false);
        assert.strictEqual(isIndexableSite(site('u2', [], { origin: 'scan' })), false);
    });

    it('builds the URL through one href function', () => {
        assert.strictEqual(alternativesHref('subject'), '/alternatives/subject');
    });
});

describe('derived labelling (pinned honest wording)', () => {
    it('pins the derived / closest-by-shared-tools label', () => {
        assert.strictEqual(
            ALTERNATIVES_DERIVED_LABEL,
            'Derived from shared tools - closest by shared tools. Not curated or edited by hand.',
        );
    });

    it('pins the page title and description wording', () => {
        assert.strictEqual(
            alternativesPageTitle('Subject Tool'),
            'Subject Tool alternatives, closest by shared tools | WhyKnot',
        );
        assert.strictEqual(
            alternativesPageDescription('Subject Tool', 7),
            '7 sites closest to Subject Tool by shared tools, derived from the stack each site runs in the WhyKnot library. Not curated.',
        );
        assert.strictEqual(
            alternativesPageDescription('Subject Tool', 1),
            '1 site closest to Subject Tool by shared tools, derived from the stack each site runs in the WhyKnot library. Not curated.',
        );
    });

    it('pins the method note, including the ranking rule from the derived fn', () => {
        assert.strictEqual(
            ALTERNATIVES_METHOD_NOTE,
            "Derived automatically from each site's recorded stack: shared tools descending, then same category first, then slug ascending. Score never orders these edges. This is not an editorial ranking and never a sponsored placement.",
        );
    });

    const usesAlternativesPageLib = (pageSrc: string): boolean => {
        const clean = stripAstroComments(pageSrc);
        const importEnd = clean.indexOf("from '../../lib/alternatives-page';");
        if (importEnd <= 0) return false;
        const body = clean.slice(importEnd + "from '../../lib/alternatives-page';".length);
        return [
            'alternativesPageSubjects',
            'derivedAlternatives',
            'alternativesPageTitle',
            'alternativesPageDescription',
            'ALTERNATIVES_METHOD_NOTE',
            'AlternativesGraph',
        ].every((needle) => body.includes(needle));
    };

    const wrapsAltGraphHead = (cssSrc: string): boolean => {
        const blocks = extractCssRuleBlocks(stripCssComments(cssSrc), /^\.alt-graph-head$/);
        return blocks.some((b) => b.includes('flex-wrap: wrap'));
    };

    it('the built page renders through the pinned lib and the profile graph component', () => {
        const page = readSource(import.meta.url, '../pages/alternatives/[slug].astro');
        assert.strictEqual(usesAlternativesPageLib(page), true);
    });

    it('negative control: importing without using the alternatives lib fails the guard', () => {
        const importOnly =
            "import { alternativesPageSubjects, derivedAlternatives, alternativesPageTitle, alternativesPageDescription, ALTERNATIVES_METHOD_NOTE } from '../../lib/alternatives-page';\n<main>hardcoded</main>";
        assert.strictEqual(usesAlternativesPageLib(importOnly), false);
    });

    it('the shared graph head wraps in primitives.css, so the profile button is not truncated at phone width', () => {
        const css = readSource(import.meta.url, '../styles/components/primitives.css');
        assert.strictEqual(wrapsAltGraphHead(css), true);
    });

    it('negative control: .alt-graph-head without flex-wrap: wrap fails the CSS guard', () => {
        assert.strictEqual(wrapsAltGraphHead('.alt-graph-head { display: flex; flex-wrap: nowrap; }'), false);
    });
});

describe('sitemap wiring for /alternatives/<slug>', () => {
    function input(overrides: Partial<SitemapInput> = {}): SitemapInput {
        return {
            today: '2026-12-11',
            sites: library.map((s) => ({ slug: s.slug, origin: s.origin, reviewed: s.reviewed })),
            categories: [],
            stacks: [],
            collections: [],
            topics: [],
            launches: [],
            makers: [],
            issues: [],
            ...overrides,
        };
    }

    it('lists exactly the page subjects: no solitary, no unreviewed scan, no duplicates', () => {
        const pages = buildSitemapPages(input({ alternatives: alternativesPageSubjects(library) }));
        const urls = pages.map((p) => p.url);
        const altUrls = urls.filter((u) => u.startsWith('/alternatives/'));
        // Exact sorted set, identical to the subjects set above.
        assert.deepStrictEqual([...altUrls].sort(), [
            '/alternatives/one-high',
            '/alternatives/one-low',
            '/alternatives/one-same-cat',
            '/alternatives/scan-reviewed',
            '/alternatives/subject',
            '/alternatives/three-shared',
            '/alternatives/tie-a',
            '/alternatives/tie-b',
            '/alternatives/two-shared',
        ]);
        assert.strictEqual(new Set(urls).size, urls.length, 'no URL is listed twice');
    });

    it('lists no alternatives URL when the caller passes no subjects (backwards compatible)', () => {
        const urls = buildSitemapPages(input()).map((p) => p.url);
        assert.strictEqual(
            urls.some((u) => u.startsWith('/alternatives/')),
            false,
        );
    });
});
