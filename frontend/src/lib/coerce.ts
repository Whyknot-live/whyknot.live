/**
 * Pure payload coercion helpers shared by build-time merge and schema modules.
 *
 * Kept Astro-free and fetch-free so schema and merge modules can import validation helpers without
 * pulling in network or framework code.
 */

/** Return a trimmed non-empty string, or `null` otherwise. */
export function text(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

/** Return a plain `YYYY-MM-DD` date string, or `null` rather than guessing a timezone. */
export function isoDay(value: unknown): string | null {
    const asText = text(value);
    if (!asText) return null;
    return /^\d{4}-\d{2}-\d{2}$/.test(asText) ? asText : null;
}

/** Return a finite numeric score rounded and clamped to `[0, 100]`, or `null` otherwise. */
export function score(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : null;
}
