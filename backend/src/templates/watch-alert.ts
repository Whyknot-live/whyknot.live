/**
 * Watch-alert emails (GOAL-10 slice A): the double-opt-in confirm mail and
 * the review-approved alert. Same voice and shape as the newsletter confirm
 * template: short, declarative, one action. No fabricated claims — the alert
 * says a review was approved and links to the profile it is on.
 */
import { escapeHtml } from './newsletter-531';

export interface WatchConfirmEmailInput {
    email: string;
    confirmUrl: string;
}

export function buildWatchConfirmHtml({ email, confirmUrl }: WatchConfirmEmailInput): string {
    const safeEmail = escapeHtml(email);
    const safeUrl = escapeHtml(confirmUrl);
    return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="x-apple-disable-reformatting">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <meta name="supported-color-schemes" content="light">
    <title>Confirm your watch alert email</title>
</head>
<body style="margin: 0; padding: 0; width: 100%; -webkit-font-smoothing: antialiased; background-color: #f2fbfa;">
    <div role="article" aria-roledescription="email" aria-label="Confirm your WhyKnot watch alert email" lang="en">
        <table align="center" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin: 0; padding: 0; width: 100%; background-color: #f2fbfa;">
            <tr>
                <td align="center" style="padding: 32px 16px;">
                    <table width="600" cellpadding="0" cellspacing="0" role="presentation" style="margin: 0 auto; width: 600px; max-width: 100%; background-color: #ffffff; border-radius: 16px;">
                        <tr>
                            <td style="padding: 40px 48px 32px; text-align: center;">
                                <div style="font-size: 28px; color: #20c5b5; letter-spacing: 0.02em; text-transform: uppercase;">whyknot.live</div>
                                <h1 style="margin: 16px 0 0; font-size: 26px; line-height: 1.25; color: #092a28;">One click confirms your watch alerts.</h1>
                                <p style="margin: 12px 0 0; font-size: 15px; line-height: 1.6; color: #486664;">
                                    You asked for email alerts on a site you watch, at ${safeEmail}. Confirm and we will email you when a review on that profile is approved.
                                </p>
                                <p style="margin: 24px 0 0;"><a href="${safeUrl}" style="display: inline-block; padding: 12px 24px; font-size: 15px; font-weight: 700; color: #042726; background-color: #20c5b5; text-decoration: none; border-radius: 8px;">Confirm alert email</a></p>
                                <p style="margin: 20px 0 0; font-size: 13px; line-height: 1.6; color: #486664;">
                                    Or paste this link:<br><a href="${safeUrl}" style="color: #0aa895; word-break: break-all;">${safeUrl}</a>
                                </p>
                                <p style="margin: 20px 0 0; font-size: 12px; line-height: 1.6; color: #486664; padding-top: 20px; border-top: 1px solid rgba(78,104,102,0.28);">
                                    Didn't request this? Ignore this email — nothing was confirmed.
                                </p>
                            </td>
                        </tr>
                    </table>
                </td>
            </tr>
        </table>
    </div>
</body>
</html>
    `.trim();
}

export function buildWatchConfirmText({ email, confirmUrl }: WatchConfirmEmailInput): string {
    return `
WhyKnot — confirm your watch alert email

One click confirms ${email} for watch alerts.
We will email you when a review on a profile you watch is approved.

Confirm: ${confirmUrl}

Didn't request this? Ignore this email — nothing was confirmed.
WhyKnot Live · hello@whyknot.live
    `.trim();
}

export interface WatchAlertEmailInput {
    siteSlug: string;
    siteUrl: string;
    unsubscribeUrl: string;
    /** Per-type copy (gap-4 slices); omitted = the original review-approved copy, byte-identical. */
    headline?: string;
    introLine?: string;
    unsubscribeKind?: string;
}

export function buildWatchAlertHtml({
    siteSlug,
    siteUrl,
    unsubscribeUrl,
    headline,
    introLine,
    unsubscribeKind,
}: WatchAlertEmailInput): string {
    const safeSlug = escapeHtml(siteSlug);
    const safeUrl = escapeHtml(siteUrl);
    const safeUnsub = escapeHtml(unsubscribeUrl);
    const safeHeadline = escapeHtml(headline ?? `A review was approved on ${siteSlug}.`);
    const safeTitle = headline ? safeHeadline : `A review was approved on ${safeSlug}`;
    const safeIntro = escapeHtml(introLine ?? 'A review you were watching is now public on the profile.');
    const safeKind = escapeHtml(unsubscribeKind ?? 'review alerts');
    return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="x-apple-disable-reformatting">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <meta name="supported-color-schemes" content="light">
    <title>${safeTitle}</title>
</head>
<body style="margin: 0; padding: 0; width: 100%; -webkit-font-smoothing: antialiased; background-color: #f2fbfa;">
    <div role="article" aria-roledescription="email" aria-label="${safeTitle}" lang="en">
        <table align="center" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin: 0; padding: 0; width: 100%; background-color: #f2fbfa;">
            <tr>
                <td align="center" style="padding: 32px 16px;">
                    <table width="600" cellpadding="0" cellspacing="0" role="presentation" style="margin: 0 auto; width: 600px; max-width: 100%; background-color: #ffffff; border-radius: 16px;">
                        <tr>
                            <td style="padding: 40px 48px 32px; text-align: center;">
                                <div style="font-size: 28px; color: #20c5b5; letter-spacing: 0.02em; text-transform: uppercase;">whyknot.live</div>
                                <h1 style="margin: 16px 0 0; font-size: 26px; line-height: 1.25; color: #092a28;">${safeHeadline}</h1>
                                <p style="margin: 12px 0 0; font-size: 15px; line-height: 1.6; color: #486664;">
                                    ${safeIntro}
                                </p>
                                <p style="margin: 24px 0 0;"><a href="${safeUrl}" style="display: inline-block; padding: 12px 24px; font-size: 15px; font-weight: 700; color: #042726; background-color: #20c5b5; text-decoration: none; border-radius: 8px;">Read the profile</a></p>
                                <p style="margin: 20px 0 0; font-size: 13px; line-height: 1.6; color: #486664;">
                                    Or paste this link:<br><a href="${safeUrl}" style="color: #0aa895; word-break: break-all;">${safeUrl}</a>
                                </p>
                                <p style="margin: 20px 0 0; font-size: 12px; line-height: 1.6; color: #486664; padding-top: 20px; border-top: 1px solid rgba(78,104,102,0.28);">
                                    You're receiving this because you confirmed ${safeKind} for ${safeSlug}. <a href="${safeUnsub}" style="color: #0aa895;">Unsubscribe from ${safeKind}</a> — one click, no login. This email only covers ${safeKind}.
                                </p>
                            </td>
                        </tr>
                    </table>
                </td>
            </tr>
        </table>
    </div>
</body>
</html>
    `.trim();
}

export function buildWatchAlertText({
    siteSlug,
    siteUrl,
    unsubscribeUrl,
    headline,
    introLine,
    unsubscribeKind,
}: WatchAlertEmailInput): string {
    const safeHeadline = headline ?? `a review was approved on ${siteSlug}`;
    const safeIntro = introLine ?? 'A review you were watching is now public on the profile.';
    const safeKind = unsubscribeKind ?? 'review alerts';
    return `
WhyKnot — ${safeHeadline}

${safeIntro}

Read it: ${siteUrl}

You're receiving this because you confirmed ${safeKind} for ${siteSlug}.
Unsubscribe from ${safeKind}: ${unsubscribeUrl}
WhyKnot Live · hello@whyknot.live
    `.trim();
}
