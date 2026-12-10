/**
 * topics — pure canonical topic/category resolution helpers.
 *
 * Astro-free so both .astro pages and unit tests share one mapping rule.
 */

export interface TopicLike {
    slug: string;
    name: string;
    category?: string;
}

export interface CategorizedSite {
    category: string;
}

function normalize(value: string): string {
    return value.trim().toLowerCase();
}

function toSlug(value: string): string {
    return normalize(value)
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/** True when a site's category belongs to the given canonical topic. */
export function siteMatchesTopic(site: CategorizedSite, topic: TopicLike): boolean {
    const siteCategory = normalize(site.category);
    if (topic.category && normalize(topic.category) === siteCategory) {
        return true;
    }
    return toSlug(site.category) === topic.slug || normalize(topic.name) === siteCategory;
}

/** Resolve all sites belonging to a canonical topic. */
export function sitesForTopic<T extends CategorizedSite>(sites: readonly T[], topic: TopicLike): T[] {
    return sites.filter((site) => siteMatchesTopic(site, topic));
}

/** Find the canonical topic for a site's category. */
export function topicForCategory<T extends TopicLike>(category: string, topics: readonly T[]): T | undefined {
    return topics.find((topic) => siteMatchesTopic({ category }, topic));
}

/** Resolve the canonical topic slug for a site's category (falls back to slugified category). */
export function topicSlugForCategory(category: string, topics: readonly TopicLike[]): string {
    return topicForCategory(category, topics)?.slug ?? toSlug(category);
}
