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

export type SponsorSlotId = 'launch-boost' | 'newsletter'

export interface SponsorAvailabilitySummary {
    openDays: number
    windowDays: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null
}

/**
 * Count open days for one slot. Returns null (unknown) unless every day in
 * a non-empty `days` array carries a boolean `available` for the slot —
 * one malformed day makes the whole read unknown rather than guessed.
 */
export function summariseSponsorAvailability(
    payload: unknown,
    slot: SponsorSlotId,
): SponsorAvailabilitySummary | null {
    if (!isRecord(payload) || !Array.isArray(payload.days) || payload.days.length === 0) return null
    let openDays = 0
    for (const day of payload.days) {
        if (!isRecord(day) || !isRecord(day.slots)) return null
        const info = day.slots[slot]
        if (!isRecord(info) || typeof info.available !== 'boolean') return null
        if (info.available) openDays += 1
    }
    const declared = payload.windowDays
    const windowDays =
        typeof declared === 'number' && Number.isInteger(declared) && declared > 0
            ? declared
            : payload.days.length
    return { openDays, windowDays }
}

/** The one availability sentence a slot card may show, per switch + source state. */
export function sponsorSlotAvailabilityLabel(input: {
    checkoutOpen: boolean
    summary: SponsorAvailabilitySummary | null
}): string {
    if (!input.checkoutOpen) return 'Booking opens at launch. Availability is not shown yet.'
    if (!input.summary) return 'Availability is not shown yet.'
    if (input.summary.openDays === 0) return `No days open in the next ${input.summary.windowDays} days.`
    return `${input.summary.openDays} of ${input.summary.windowDays} days open`
}
