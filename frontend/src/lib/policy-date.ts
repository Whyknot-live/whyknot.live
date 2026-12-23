/**
 * The "Last updated" date of the policy pages. Set it at release, to the release
 * day. `bun run release-check` fails when a policy page changed after it.
 */
export const POLICY_UPDATED = '2026-12-24'

export const policyUpdatedLabel = new Date(`${POLICY_UPDATED}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
})

/** True when the printed date is older than the last change. Both are YYYY-MM-DD. */
export function isStale(updated: string, lastChange: string): boolean {
    return updated < lastChange
}
