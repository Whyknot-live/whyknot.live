/**
 * Client-side query-parameter resolvers for /payment/failure and /payment/success.
 *
 * Astro builds this site with `output: 'static'`, so query strings are empty at
 * build time. These pure functions parse `window.location.search` in the browser
 * and enforce an explicit allowlist so arbitrary URL inputs cannot spoof plans
 * or inject markup.
 */

export type AllowedPlan = 'verified' | 'pro' | 'team' | 'sponsor'

export const PLAN_LABELS: Readonly<Record<AllowedPlan, string>> = {
    verified: 'Verified',
    pro: 'Pro',
    team: 'Team',
    sponsor: 'Sponsor',
}

export interface PaymentFailureResult {
    reason: 'verify' | 'cancelled'
    paymentId?: string
    title: string
    description: string
}

export interface PaymentSuccessResult {
    plan?: AllowedPlan
    planLabel?: string
    description: string
}

const PAYMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/
const SUCCESS_BASE_COPY =
    'Receipt sent by email with GST invoice. Entitlement is active. Claim your profile or submit your launch.'

function sanitizePaymentId(raw: string | null): string | undefined {
    const trimmed = raw?.trim() ?? ''
    if (!trimmed || !PAYMENT_ID_PATTERN.test(trimmed)) return undefined
    return trimmed
}

export function resolvePaymentFailure(search: string): PaymentFailureResult {
    const params = new URLSearchParams(search)
    const reason = params.get('reason')?.trim().toLowerCase()

    if (reason === 'verify') {
        const paymentId = sanitizePaymentId(params.get('payment_id'))
        const description = paymentId
            ? `We could not verify the payment signature. No entitlement was granted. Contact us with your payment ID: ${paymentId}.`
            : 'We could not verify the payment signature. No entitlement was granted. Contact us with your payment ID.'
        return {
            reason: 'verify',
            paymentId,
            title: 'Verification pending.',
            description,
        }
    }

    return {
        reason: 'cancelled',
        title: 'No charge made.',
        description: 'Checkout was closed before completion. No charge was made.',
    }
}

export function resolvePaymentSuccess(search: string): PaymentSuccessResult {
    const params = new URLSearchParams(search)
    const rawPlan = params.get('plan')?.trim().toLowerCase() ?? ''

    if (rawPlan in PLAN_LABELS) {
        const plan = rawPlan as AllowedPlan
        const planLabel = PLAN_LABELS[plan]
        return {
            plan,
            planLabel,
            description: `Plan: ${planLabel}. ${SUCCESS_BASE_COPY}`,
        }
    }

    return {
        description: SUCCESS_BASE_COPY,
    }
}
