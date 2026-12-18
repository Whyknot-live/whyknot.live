/**
 * Resolves a route path or explicit canonical URL against the site origin and
 * strips trailing slashes from every non-root pathname while preserving `/` for
 * the root URL. Keeps `<link rel="canonical">`, `og:url`, and `twitter:url`
 * aligned with the slashless URLs emitted by `sitemap.xml`.
 */
export function normalizeCanonicalUrl(pathOrUrl: string, site: string): string {
    const resolved = new URL(pathOrUrl || '/', site);
    if (resolved.pathname.length > 1) {
        resolved.pathname = resolved.pathname.replace(/\/+$/, '') || '/';
    }
    return resolved.href;
}
