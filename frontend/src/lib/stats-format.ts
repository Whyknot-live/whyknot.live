/**
 * Number formatting for the stats page. Kept in its own file so it can be tested without a DOM,
 * and so the page never carries its own ad-hoc `toFixed` or a separator that differs by locale.
 *
 * Rule 7 of Jay's taste core: numbers are set in mono and shown as real figures, not rounded into
 * a claim they cannot support. So there is no "1.2k" here — a count is exact or it is nothing.
 */

/**
 * Format a count for display.
 *
 * Grouping is fixed to `en-IN`, the site's own locale: a reader in the US and a reader in India
 * must see the same digits under the same label, or two screenshots of one page look like two
 * different numbers.
 */
export function formatCount(value: number): string {
    if (!Number.isFinite(value) || value < 0) return '—';
    return new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(Math.floor(value));
}

/**
 * Is this figure a real count the page can honestly show?
 *
 * A missing figure, a `null`, a `NaN`, an infinity or a negative is not a count. `formatCount`
 * draws each one as a bare em dash, which on its own tells the reader nothing: the stats page
 * needs to treat it as a failed read and show its error sentence instead (review F7, 6 Dec 2026).
 * Zero is a real reading, so it passes.
 */
export function isReadableCount(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * The board frame's daily-views series, or null when it cannot be drawn honestly:
 * fewer than two points is a dot, not a trend, and any malformed point voids the
 * series rather than plotting a guess. Counts floor like `formatCount` draws them.
 */
export function dailyViewsSeries(value: unknown): number[] | null {
    if (!Array.isArray(value) || value.length < 2) return null;
    if (!value.every(isReadableCount)) return null;
    return value.map((n) => Math.floor(n));
}

/**
 * The sentence a page shows above its figures. `readAt` comes from the API so a stale build is
 * visible as stale rather than passed off as current.
 */
export function readAtLabel(readAt: string | undefined, now: Date = new Date()): string {
    if (!readAt) return 'Counted just now.';
    const when = new Date(readAt);
    if (Number.isNaN(when.valueOf())) return 'Counted just now.';

    const sameDay =
        when.getUTCFullYear() === now.getUTCFullYear() &&
        when.getUTCMonth() === now.getUTCMonth() &&
        when.getUTCDate() === now.getUTCDate();

    // A full timestamp only when it is not today: "counted at 14:03" on a three-day-old build
    // would read as today's number.
    return sameDay ? 'Counted today.' : `Counted on ${when.toISOString().slice(0, 10)}.`;
}
