/**
 * Whether visit counting is switched on in this build. Without the PostHog key
 * nothing is counted by PostHog or Google, so no notice is shown, Google is not
 * asked about, and the policy pages say counting is not switched on.
 */
export function countingOn(env: Record<string, unknown> | undefined): boolean {
    return String(env?.PUBLIC_POSTHOG_KEY ?? '').trim() !== ''
}
