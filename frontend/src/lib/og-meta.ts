/**
 * Pure Open Graph and Twitter card image metadata resolver for Head.astro.
 *
 * Emits 1200x630 dimensions only for the default card asset or when explicit
 * positive integer dimensions are supplied, so external screenshots of unknown
 * aspect ratio are never mis-cropped by social crawlers.
 */
export const DEFAULT_OG_IMAGE = '/images/og-image.png';
export const DEFAULT_OG_IMAGE_WIDTH = 1200;
export const DEFAULT_OG_IMAGE_HEIGHT = 630;
export const DEFAULT_OG_IMAGE_ALT =
    'WhyKnot — Curated directory of websites and tools, scored and verified.';

export interface OgMetaInput {
    site: string;
    title?: string;
    image?: string | null;
    imageAlt?: string | null;
    imageWidth?: number;
    imageHeight?: number;
}

export interface OgMeta {
    imageUrl: string;
    imageAlt: string;
    imageWidth?: number;
    imageHeight?: number;
}

/**
 * Return the normalized URL when `value` is a valid `https://` URL with a
 * hostname; otherwise return `undefined`.
 */
export function validHttpsImageUrl(value?: string | null): string | undefined {
    if (typeof value !== 'string') return undefined;
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'https:' || !parsed.hostname) return undefined;
        return parsed.href;
    } catch {
        return undefined;
    }
}

function isPositiveInteger(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function resolveImageUrl(image: string | null | undefined, site: string, defaultUrl: string): string {
    if (typeof image !== 'string') return defaultUrl;
    const trimmed = image.trim();
    if (!trimmed) return defaultUrl;

    // Allow same-origin absolute paths (single leading slash, never protocol-relative //).
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
        try {
            return new URL(trimmed, site).href;
        } catch {
            return defaultUrl;
        }
    }

    return validHttpsImageUrl(trimmed) ?? defaultUrl;
}

export function resolveOgMeta(input: OgMetaInput): OgMeta {
    const defaultUrl = new URL(DEFAULT_OG_IMAGE, input.site).href;
    const imageUrl = resolveImageUrl(input.image, input.site, defaultUrl);

    const explicitAlt = typeof input.imageAlt === 'string' ? input.imageAlt.trim() : '';
    const fallbackTitle = typeof input.title === 'string' ? input.title.trim() : '';
    const imageAlt = explicitAlt || fallbackTitle || DEFAULT_OG_IMAGE_ALT;

    if (isPositiveInteger(input.imageWidth) && isPositiveInteger(input.imageHeight)) {
        return {
            imageUrl,
            imageAlt,
            imageWidth: input.imageWidth,
            imageHeight: input.imageHeight,
        };
    }

    if (imageUrl === defaultUrl) {
        return {
            imageUrl,
            imageAlt,
            imageWidth: DEFAULT_OG_IMAGE_WIDTH,
            imageHeight: DEFAULT_OG_IMAGE_HEIGHT,
        };
    }

    return {
        imageUrl,
        imageAlt,
    };
}
