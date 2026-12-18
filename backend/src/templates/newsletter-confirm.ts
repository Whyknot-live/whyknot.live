/**
 * Double-opt-in confirm email for the 5-3-1 newsletter.
 * Matches the issue template's voice: short, declarative, no puns, no emojis.
 * The confirm link is the only action — one click, no login.
 */
import { renderSingleActionEmail } from './email-layout'

export interface ConfirmEmailInput {
    email: string
    confirmUrl: string
}

export function buildConfirmEmailHtml({ email, confirmUrl }: ConfirmEmailInput): string {
    return renderSingleActionEmail({
        title: 'Confirm your subscription',
        ariaLabel: 'Confirm your WhyKnot 5-3-1 subscription',
        headline: 'One click confirms your Sunday roundup.',
        intro: `You're receiving the WhyKnot 5-3-1 at ${email}. Confirm and five rising sites, three editor deals and one underdog land in your inbox every week.`,
        actionUrl: confirmUrl,
        actionLabel: 'Confirm subscription',
        footerText: "Didn't request this? Ignore this email — nothing was subscribed.",
    })
}

export function buildConfirmEmailText({ email, confirmUrl }: ConfirmEmailInput): string {
    return `
WhyKnot 5-3-1 — confirm your subscription

One click confirms the Sunday roundup for ${email}.
Five rising sites, three editor deals, one underdog, every week.

Confirm: ${confirmUrl}

Didn't request this? Ignore this email — nothing was subscribed.
WhyKnot Live · hello@whyknot.live
    `.trim()
}
