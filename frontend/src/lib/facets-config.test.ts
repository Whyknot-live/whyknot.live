import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { facetTerms, sitesForFacet } from './facet-terms';
import {
    FACET_CONFIGS,
    buildFacetPaths,
    buildStackFacetPaths,
    buildTopicFacetPaths,
} from './facets-config';

interface SampleSite {
    slug: string;
    category: string;
    intent?: string;
    industry?: string;
    style?: string;
    stack: string[];
}

const SAMPLE_SITES: SampleSite[] = [
    {
        slug: 'linear',
        category: 'Project Tools',
        intent: 'Planning',
        industry: 'SaaS',
        style: 'Minimal',
        stack: ['React', 'TypeScript'],
    },
    {
        slug: 'raycast',
        category: 'Developer Tools',
        intent: 'Productivity',
        industry: 'SaaS',
        style: 'Dark',
        stack: ['Next.js', 'TypeScript'],
    },
    {
        slug: 'height',
        category: 'project tools',
        intent: 'Planning',
        style: 'Minimal',
        stack: ['react'],
    },
];

describe('facetTerms and sitesForFacet', () => {
    it('aggregates facet terms by slug, sorts alphabetically, and skips missing values', () => {
        assert.deepEqual(facetTerms(SAMPLE_SITES, 'category'), [
            { value: 'Developer Tools', slug: 'developer-tools', count: 1 },
            { value: 'Project Tools', slug: 'project-tools', count: 2 },
        ]);
        assert.deepEqual(facetTerms(SAMPLE_SITES, 'industry'), [
            { value: 'SaaS', slug: 'saas', count: 2 },
        ]);
    });

    it('matches sites by normalized facet slug', () => {
        const matched = sitesForFacet(SAMPLE_SITES, 'category', 'project-tools');
        assert.deepEqual(
            matched.map((site) => site.slug),
            ['linear', 'height'],
        );
        assert.deepEqual(sitesForFacet(SAMPLE_SITES, 'industry', 'nonexistent'), []);
    });
});

describe('FACET_CONFIGS', () => {
    it('formats metadata for all six taxonomy routes', () => {
        assert.equal(FACET_CONFIGS.categories.base, 'categories');
        assert.equal(FACET_CONFIGS.categories.eyebrow, 'Category');
        assert.equal(FACET_CONFIGS.categories.parentLabel, 'Discover');
        assert.equal(FACET_CONFIGS.categories.parentHref, '/discover/');
        assert.equal(FACET_CONFIGS.categories.heading('Design'), 'Design websites');
        assert.equal(FACET_CONFIGS.categories.pageTitle('Design'), 'Design websites worth exploring | WhyKnot');
        assert.equal(
            FACET_CONFIGS.categories.description('Design'),
            'Exceptional design websites, tools, and digital experiences: curated and scored by WhyKnot.',
        );
        assert.equal(FACET_CONFIGS.categories.crumb('Design'), 'Design');
        assert.equal(FACET_CONFIGS.categories.emptyTitle('Design'), 'No design sites yet');

        assert.equal(FACET_CONFIGS.intent.heading('Hiring'), 'Websites for Hiring');
        assert.equal(FACET_CONFIGS.intent.pageTitle('Hiring'), 'Websites for Hiring | WhyKnot');
        assert.equal(
            FACET_CONFIGS.intent.description('Hiring'),
            'Exceptional websites picked for one intent: Hiring. Curated and scored by WhyKnot.',
        );
        assert.equal(FACET_CONFIGS.intent.crumb('Hiring'), 'Intent: Hiring');
        assert.equal(FACET_CONFIGS.intent.emptyTitle('Hiring'), 'Nothing here yet');

        assert.equal(FACET_CONFIGS.industries.heading('Fintech'), 'Fintech websites');
        assert.equal(FACET_CONFIGS.industries.pageTitle('Fintech'), 'Fintech industry websites | WhyKnot');
        assert.equal(
            FACET_CONFIGS.industries.description('Fintech'),
            'Exceptional websites in Fintech: curated and scored by WhyKnot.',
        );
        assert.equal(FACET_CONFIGS.industries.crumb('Fintech'), 'Industry: Fintech');
        assert.equal(FACET_CONFIGS.industries.emptyTitle('Fintech'), 'Nothing here yet');

        assert.equal(FACET_CONFIGS.styles.eyebrow, 'Visual style');
        assert.equal(FACET_CONFIGS.styles.heading('Brutalist'), 'Brutalist design');
        assert.equal(FACET_CONFIGS.styles.pageTitle('Brutalist'), 'Brutalist style websites | WhyKnot');
        assert.equal(
            FACET_CONFIGS.styles.description('Brutalist'),
            'Websites with exceptional brutalist design: curated and scored by WhyKnot.',
        );
        assert.equal(FACET_CONFIGS.styles.crumb('Brutalist'), 'Style: Brutalist');
        assert.equal(FACET_CONFIGS.styles.emptyTitle('Brutalist'), 'Nothing here yet');

        assert.equal(FACET_CONFIGS.stack.eyebrow, 'Technology');
        assert.equal(FACET_CONFIGS.stack.heading('Astro'), 'Built with Astro');
        assert.equal(FACET_CONFIGS.stack.pageTitle('Astro'), 'Websites built with Astro | WhyKnot');
        assert.ok(FACET_CONFIGS.stack.description('Astro').includes('Stack detection is heuristic'));
        assert.equal(FACET_CONFIGS.stack.crumb('Astro'), 'Stack: Astro');
        assert.equal(FACET_CONFIGS.stack.emptyTitle('Astro'), 'Nothing here yet');

        assert.equal(FACET_CONFIGS.topics.parentLabel, 'Topics');
        assert.equal(FACET_CONFIGS.topics.parentHref, '/topics/');
        assert.equal(FACET_CONFIGS.topics.heading('Maps'), 'Maps');
        assert.equal(FACET_CONFIGS.topics.pageTitle('Maps'), 'Maps | WhyKnot');
        assert.equal(FACET_CONFIGS.topics.description('Maps'), '');
        assert.equal(FACET_CONFIGS.topics.crumb('Maps'), 'Maps');
        assert.equal(FACET_CONFIGS.topics.emptyTitle('Maps'), 'Nothing here yet');
    });
});

describe('pure facet path builders', () => {
    it('builds single-value facet paths for category, intent, industry, and style', () => {
        const paths = buildFacetPaths(SAMPLE_SITES, 'category');
        assert.deepEqual(
            paths.map((entry) => ({
                slug: entry.params.slug,
                value: entry.props.value,
                siteSlugs: entry.props.sites.map((site) => site.slug),
            })),
            [
                { slug: 'developer-tools', value: 'Developer Tools', siteSlugs: ['raycast'] },
                { slug: 'project-tools', value: 'Project Tools', siteSlugs: ['linear', 'height'] },
            ],
        );

        const stylePaths = buildFacetPaths(SAMPLE_SITES, 'style');
        assert.deepEqual(
            stylePaths.map((entry) => entry.params.slug),
            ['dark', 'minimal'],
        );
    });

    it('builds stack facet paths ordered by usage count then name', () => {
        const paths = buildStackFacetPaths(SAMPLE_SITES);
        assert.deepEqual(
            paths.map((entry) => ({
                slug: entry.params.slug,
                value: entry.props.value,
                siteSlugs: entry.props.sites.map((site) => site.slug),
            })),
            [
                { slug: 'react', value: 'React', siteSlugs: ['linear', 'height'] },
                { slug: 'typescript', value: 'TypeScript', siteSlugs: ['linear', 'raycast'] },
                { slug: 'next-js', value: 'Next.js', siteSlugs: ['raycast'] },
            ],
        );
    });

    it('builds topic paths matching sites by slugified category and carrying topic descriptions', () => {
        const paths = buildTopicFacetPaths(
            [
                { slug: 'project-tools', name: 'Project Tools', description: 'Planning and tracking.' },
                { slug: 'empty-topic', name: 'Empty Topic', description: 'No sites yet.' },
            ],
            SAMPLE_SITES,
        );
        assert.deepEqual(
            paths.map((entry) => ({
                slug: entry.params.slug,
                value: entry.props.value,
                description: entry.props.description,
                siteSlugs: entry.props.sites.map((site) => site.slug),
            })),
            [
                {
                    slug: 'project-tools',
                    value: 'Project Tools',
                    description: 'Planning and tracking.',
                    siteSlugs: ['linear', 'height'],
                },
                {
                    slug: 'empty-topic',
                    value: 'Empty Topic',
                    description: 'No sites yet.',
                    siteSlugs: [],
                },
            ],
        );
    });
});

// Joined from links.test.ts
import { categoryHref } from './links'
describe('categoryHref', () => {
    // The facet pages are built with slugify() (lib/facets.ts), so a category with a space or
    // capitals must reach the same URL the facet builder emits or the breadcrumb is a 404.
    it('uses the same slug the facet builder uses, not a lowercased label', () => {
        assert.strictEqual(categoryHref('Project tools'), '/categories/project-tools/')
        assert.strictEqual(categoryHref('Design & type'), '/categories/design-type/')
        assert.strictEqual(categoryHref('Scanned'), '/categories/scanned/')
    })
})
