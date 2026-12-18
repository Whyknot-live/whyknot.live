export interface LlmsSite {
    slug: string;
    name: string;
    tagline: string;
    score: number;
}

export interface LlmsCollection {
    slug: string;
    name: string;
    description: string;
}

export interface LlmsTopic {
    slug: string;
    name: string;
    description: string;
}

export interface LlmsTxtInput {
    sites: readonly LlmsSite[];
    collections: readonly LlmsCollection[];
    topics: readonly LlmsTopic[];
    /** Slugs backed by checked-in `sites` entries that actually have a `report.md` route. */
    reportSlugs: ReadonlySet<string>;
}

export function buildLlmsTxt(input: LlmsTxtInput): string {
    const { sites, collections, topics, reportSlugs } = input;
    const lines = [
        '# WhyKnot',
        '',
        '> Discover exceptional websites: scored for quality and performance, labeled by verification state.',
        '',
        '## Browse',
        '',
        '- Discover: https://www.whyknot.live/discover',
        '- Trending: https://www.whyknot.live/trending',
        '- Rising: https://www.whyknot.live/rising',
        '- New: https://www.whyknot.live/new',
        "- Editor's picks: https://www.whyknot.live/editors-picks",
        '- Collections: https://www.whyknot.live/collections',
        '- Topics: https://www.whyknot.live/topics',
        '',
        '## Sites',
        '',
        ...sites.map(
            (site) =>
                `- [${site.name}](https://www.whyknot.live/sites/${site.slug}): ${site.tagline} (score ${site.score})`,
        ),
        '',
        '## Collections',
        '',
        ...collections.map(
            (collection) =>
                `- [${collection.name}](https://www.whyknot.live/collections/${collection.slug}): ${collection.description}`,
        ),
        '',
        '## Topics',
        '',
        ...topics.map(
            (topic) => `- [${topic.name}](https://www.whyknot.live/topics/${topic.slug}): ${topic.description}`,
        ),
        '',
        '## Machine-readable profiles',
        '',
        ...sites
            .filter((site) => reportSlugs.has(site.slug))
            .map((site) => `- [${site.name} report](https://www.whyknot.live/sites/${site.slug}/report.md)`),
        '',
        'Full profiles with provenance: https://www.whyknot.live/llms-full.txt',
        '',
    ];

    return lines.join('\n');
}

export function buildLlmsTxtResponse(input: LlmsTxtInput): Response {
    return new Response(buildLlmsTxt(input), {
        status: 200,
        headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400',
        },
    });
}
