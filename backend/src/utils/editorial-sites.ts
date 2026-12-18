/**
 * Editorial slug -> canonical URL host, resolved from the frontend's own
 * checked-in collection (`frontend/src/content/sites.json`, loaded by
 * `frontend/src/content.config.ts:101` as the `sites` collection).
 *
 * This module IMPORTS that file — there is no backend copy of the table to
 * drift. `bun build --compile` (backend/package.json `build`) bundles the
 * JSON into the compiled binary, so the deployed service resolves editorial
 * entry-id slugs from the same registry the site pages are built from
 * (`frontend/src/lib/content.ts:104-115`, slug = entry id).
 *
 * A slug with no editorial entry is not resolved here: host-slug (scanned)
 * profiles keep the slug-as-host rule (`utils/sites.ts` `siteSlugFromHost`).
 * An entry that is present but whose URL yields no host fails closed: the
 * target host is empty and no claim can match it.
 */
import editorialSitesJson from '../../../frontend/src/content/sites.json';

/** One editorial entry as the reply gate reads it: the canonical URL only. */
export type EditorialSiteEntry = { url?: unknown };

/** Entry-id slug -> entry, the `sites.json` shape the frontend loads. */
export type EditorialSiteRegistry = Readonly<Record<string, EditorialSiteEntry>>;

/** The default registry: the frontend's checked-in sites collection itself. */
export const EDITORIAL_SITES: EditorialSiteRegistry = editorialSitesJson as EditorialSiteRegistry;

/** A host with no scheme/path/port/www, lowercased; '' when nothing remains. */
export function bareSiteHost(value: unknown): string {
    if (typeof value !== 'string') return '';
    let host = value
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '');
    host = host.split(/[/?#]/)[0];
    const colon = host.lastIndexOf(':');
    if (colon !== -1 && /^\d+$/.test(host.slice(colon + 1))) host = host.slice(0, colon);
    return host.replace(/\.+$/, '').replace(/^www\./, '');
}

function hostOfUrl(value: unknown): string {
    if (typeof value !== 'string') return '';
    try {
        return new URL(value).hostname
            .toLowerCase()
            .replace(/\.+$/, '')
            .replace(/^www\./, '');
    } catch {
        // Fail closed on an unparseable entry URL (editorial-slug judge
        // hardening): a schemeless string must not become a target host.
        return '';
    }
}

/**
 * The canonical host for an editorial entry-id slug, or null when the slug
 * has no editorial entry. An entry whose URL yields no host answers '' —
 * present but unresolvable, so callers must not fall back to the slug.
 */
export function editorialHostForSlug(slug: string, registry: EditorialSiteRegistry = EDITORIAL_SITES): string | null {
    if (!Object.hasOwn(registry, slug)) return null;
    return hostOfUrl(registry[slug]?.url);
}

/**
 * The host a maker-reply claim must prove for this review slug: the editorial
 * canonical host when an entry exists, else the slug itself as a host
 * (scanned profiles). '' means unresolvable and matches no claim.
 */
export function replyTargetHost(slug: string, registry: EditorialSiteRegistry = EDITORIAL_SITES): string {
    const editorial = editorialHostForSlug(slug, registry);
    return editorial !== null ? editorial : bareSiteHost(slug);
}
