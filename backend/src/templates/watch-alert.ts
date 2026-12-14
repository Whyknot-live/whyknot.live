/**
 * Watch-alert emails (GOAL-10 slice A): the double-opt-in confirm mail and
 * the review-approved alert. Same voice and shape as the newsletter confirm
 * template: short, declarative, one action. No fabricated claims — the alert
 * says a review was approved and links to the profile it is on.
 */
import { EMAIL_COLORS, escapeHtml, renderSingleActionEmail } from './email-layout'

export interface WatchConfirmEmailInput {
    email: string
    confirmUrl: string
}

export function buildWatchConfirmHtml({ email, confirmUrl }: WatchConfirmEmailInput): string {
    return renderSingleActionEmail({
        title: 'Confirm your watch alert email',
        ariaLabel: 'Confirm your WhyKnot watch alert email',
        headline: 'One click confirms your watch alerts.',
        intro: `You asked for email alerts on a site you watch, at ${email}. Confirm and we will email you when a review on that profile is approved.`,
        actionUrl: confirmUrl,
        actionLabel: 'Confirm alert email',
        footerText: "Didn't request this? Ignore this email — nothing was confirmed.",
    })
}

export function buildWatchConfirmText({ email, confirmUrl }: WatchConfirmEmailInput): string {
    return `
WhyKnot — confirm your watch alert email

One click confirms ${email} for watch alerts.
We will email you when a review on a profile you watch is approved.

Confirm: ${confirmUrl}

Didn't request this? Ignore this email — nothing was confirmed.
WhyKnot Live · hello@whyknot.live
    `.trim()
}

export interface WatchAlertEmailInput {
    siteSlug: string
    siteUrl: string
    unsubscribeUrl: string
    /** Per-type copy (gap-4 slices); omitted = the original review-approved copy, byte-identical. */
    headline?: string
    introLine?: string
    unsubscribeKind?: string
}

export function buildWatchAlertHtml({ siteSlug, siteUrl, unsubscribeUrl, headline, introLine, unsubscribeKind }: WatchAlertEmailInput): string {
    const safeSlug = escapeHtml(siteSlug)
    const safeUnsub = escapeHtml(unsubscribeUrl)
    const resolvedHeadline = headline ?? `A review was approved on ${siteSlug}.`
    const resolvedTitle = headline ?? `A review was approved on ${siteSlug}`
    const resolvedIntro = introLine ?? 'A review you were watching is now public on the profile.'
    const safeKind = escapeHtml(unsubscribeKind ?? 'review alerts')

    return renderSingleActionEmail({
        title: resolvedTitle,
        ariaLabel: resolvedTitle,
        headline: resolvedHeadline,
        intro: resolvedIntro,
        actionUrl: siteUrl,
        actionLabel: 'Read the profile',
        footerHtml: `You're receiving this because you confirmed ${safeKind} for ${safeSlug}. <a href="${safeUnsub}" style="color: ${EMAIL_COLORS.linkAccent};">Unsubscribe from ${safeKind}</a> — one click, no login. This email only covers ${safeKind}.`,
    })
}

export function buildWatchAlertText({ siteSlug, siteUrl, unsubscribeUrl, headline, introLine, unsubscribeKind }: WatchAlertEmailInput): string {
    const safeHeadline = headline ?? `a review was approved on ${siteSlug}`
    const safeIntro = introLine ?? 'A review you were watching is now public on the profile.'
    const safeKind = unsubscribeKind ?? 'review alerts'
    return `
WhyKnot — ${safeHeadline}

${safeIntro}

Read it: ${siteUrl}

You're receiving this because you confirmed ${safeKind} for ${siteSlug}.
Unsubscribe from ${safeKind}: ${unsubscribeUrl}
WhyKnot Live · hello@whyknot.live
    `.trim()
}
