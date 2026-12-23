/**
 * The one slug rule.
 *
 * It lives here rather than beside the page-copy helpers so a module that only needs a URL can
 * import it without pulling in `astro:content`, which a test cannot load.
 */
export function slugify(value: string): string {
    return value
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}
