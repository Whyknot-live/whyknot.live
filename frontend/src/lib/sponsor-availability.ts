/**
 * Sponsor slot availability, derived only from the existing
 * GET /api/sponsor/availability payload (backend/src/routes/sponsor.ts).
 *
 * Money honesty rules (REVERSE-ENGINEER §10 step 6): checkout closed
 * shows no count and claims nothing open; an unknown, empty or malformed
 * payload downgrades to "not shown yet" — never an open claim. The number
 * shown, when there is one, counts `available` days in the payload window
 * (capacity is 1 slot/day per type on the backend), so the copy can never
 * drift from the source that books the slot.
 */

export type SponsorSlotId = 'launch-boost' | 'newsletter';

export interface SponsorAvailabilitySummary {
    openDays: number;
    windowDays: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

/**
 * Count open days for one slot. Returns null (unknown) unless every day in
 * a non-empty `days` array carries a boolean `available` for the slot —
 * one malformed day makes the whole read unknown rather than guessed.
 * The declared window must equal the counted days, and every date must be
 * a real, unique YYYY-MM-DD day (the backend's `isValidSlotDate` shape,
 * backend/src/routes/sponsor.ts) — a mismatched or duplicated payload is
 * unknown, never a printed count over a trusted declaration.
 */
export function summariseSponsorAvailability(payload: unknown, slot: SponsorSlotId): SponsorAvailabilitySummary | null {
    if (!isRecord(payload) || !Array.isArray(payload.days) || payload.days.length === 0) return null;
    const declared = payload.windowDays;
    if (typeof declared !== 'number' || !Number.isInteger(declared) || declared !== payload.days.length) return null;
    const seenDates = new Set<string>();
    let openDays = 0;
    for (const day of payload.days) {
        if (!isRecord(day) || !isRecord(day.slots)) return null;
        if (typeof day.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day.date)) return null;
        const parsed = new Date(`${day.date}T00:00:00.000Z`);
        if (Number.isNaN(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== day.date) return null;
        if (seenDates.has(day.date)) return null;
        seenDates.add(day.date);
        const info = day.slots[slot];
        if (!isRecord(info) || typeof info.available !== 'boolean') return null;
        if (info.available) openDays += 1;
    }
    return { openDays, windowDays: declared };
}

/** The one availability sentence a slot card may show, per switch + source state. */
export function sponsorSlotAvailabilityLabel(input: {
    checkoutOpen: boolean;
    summary: SponsorAvailabilitySummary | null;
}): string {
    if (!input.checkoutOpen) return 'Booking opens at launch. Availability is not shown yet.';
    if (!input.summary) return 'Availability is not shown yet.';
    if (input.summary.openDays === 0) return `No days open in the next ${input.summary.windowDays} days.`;
    return `${input.summary.openDays} of ${input.summary.windowDays} days open`;
}
