import { slugify } from './slug';

/**
 * The URL of a category's facet page.
 *
 * `lib/facets.ts` builds those pages with `slugify()`, so a breadcrumb that lowercases the label
 * instead ("Design & type" → `/categories/design & type`) links to a page the build never made.
 */
export function categoryHref(value: string): string {
    return `/categories/${slugify(value)}/`;
}
