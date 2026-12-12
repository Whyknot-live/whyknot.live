export const BRAND_NAME = 'WhyKnot';
export const DEFAULT_TITLE = 'WhyKnot | Discover websites worth finding';

const ROOT_PREFIX_RE = /^WhyKnot\s*\|\s*(.+)$/;
const BRAND_SUFFIX_RE = /\s*(?:\||[-–—])\s*WhyKnot$/;

/**
 * Normalizes page titles so every non-root route ends with `| WhyKnot`
 * without duplicating the brand suffix, while preserving root-style
 * `WhyKnot | <tagline>` titles (such as the homepage).
 */
export function formatPageTitle(rawTitle?: string): string {
    const trimmed = rawTitle?.trim() ?? '';
    if (!trimmed || trimmed === BRAND_NAME) {
        return DEFAULT_TITLE;
    }

    const rootMatch = trimmed.match(ROOT_PREFIX_RE);
    if (rootMatch) {
        return `${BRAND_NAME} | ${rootMatch[1].trim()}`;
    }

    const withoutSuffix = trimmed.replace(BRAND_SUFFIX_RE, '').trim();
    if (!withoutSuffix) {
        return DEFAULT_TITLE;
    }

    return `${withoutSuffix} | ${BRAND_NAME}`;
}
