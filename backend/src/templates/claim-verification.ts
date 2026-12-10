/**
 * Maker-claim verification email template (Resend).
 * Voice: short, declarative, no puns, no emojis, no exclamation marks.
 * Sends the minted verification token and exact setup steps for the selected method.
 */
import { escapeHtml } from './newsletter-531'
import type { ClaimMethod } from '../utils/verify-checks'

export interface ClaimVerificationEmailInput {
  makerHandle: string
  domain: string
  method: ClaimMethod
  token: string
  expected: string
  filePath: string
  claimUrl?: string
}

function methodLabel(method: ClaimMethod): string {
  switch (method) {
    case 'dns':
      return 'DNS record'
    case 'file':
      return 'HTML file'
    case 'meta':
      return 'Meta tag'
  }
}

function methodRows(input: ClaimVerificationEmailInput): Array<{ label: string; value: string; code?: boolean }> {
  if (input.method === 'dns') {
    return [
      { label: 'Type', value: 'TXT', code: true },
      { label: 'Host', value: '@', code: true },
      { label: 'Value', value: input.expected, code: true },
      { label: 'Propagation', value: 'Minutes to 24 hours' },
    ]
  }
  if (input.method === 'file') {
    return [
      { label: 'Path', value: input.filePath, code: true },
      { label: 'Contents', value: input.expected, code: true },
      { label: 'Note', value: 'Redirects are not followed. Serve the file at the exact path.' },
    ]
  }
  return [
    { label: 'Tag', value: `<meta name="whyknot-verify" content="${input.token}">`, code: true },
    { label: 'Location', value: 'Homepage <head> served to logged-out visitors (redirect targets count).' },
    { label: 'Note', value: 'Keep the tag in place until verification and review complete.' },
  ]
}

export function buildClaimVerificationEmailHtml(input: ClaimVerificationEmailInput): string {
  const safeHandle = escapeHtml(input.makerHandle)
  const safeDomain = escapeHtml(input.domain)
  const safeMethod = escapeHtml(methodLabel(input.method))
  const safeToken = escapeHtml(input.token)
  const safeClaimUrl = input.claimUrl ? escapeHtml(input.claimUrl) : ''
  const rowsHtml = methodRows(input)
    .map((row) => {
      const safeLabel = escapeHtml(row.label)
      const safeVal = escapeHtml(row.value)
      const cell = row.code
        ? `<code style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 13px; color: #092a28; word-break: break-all;">${safeVal}</code>`
        : `<span style="font-size: 14px; color: #486664;">${safeVal}</span>`
      return `
        <tr>
          <th align="left" style="padding: 10px 14px; width: 120px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; color: #486664; background-color: #f6fafa; border-bottom: 1px solid #d8e7e4;">${safeLabel}</th>
          <td style="padding: 10px 14px; border-bottom: 1px solid #d8e7e4;">${cell}</td>
        </tr>`
    })
    .join('')

  const resumeBlock = safeClaimUrl
    ? `<p style="margin: 24px 0 0;"><a href="${safeClaimUrl}" style="display: inline-block; padding: 12px 24px; font-size: 14px; font-weight: 700; color: #042726; background-color: #20c5b5; text-decoration: none; border-radius: 999px;">Return to claim verification</a></p>`
    : ''

  return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="x-apple-disable-reformatting">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <meta name="supported-color-schemes" content="light">
    <title>Verify your WhyKnot maker claim</title>
</head>
<body style="margin: 0; padding: 0; width: 100%; -webkit-font-smoothing: antialiased; background-color: #f2fbfa;">
    <div role="article" aria-roledescription="email" aria-label="Verify your WhyKnot maker claim" lang="en">
        <table align="center" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin: 0; padding: 0; width: 100%; background-color: #f2fbfa;">
            <tr>
                <td align="center" style="padding: 32px 16px;">
                    <table width="600" cellpadding="0" cellspacing="0" role="presentation" style="margin: 0 auto; width: 600px; max-width: 100%; background-color: #ffffff; border: 1px solid #d8e7e4; border-radius: 16px;">
                        <tr>
                            <td style="padding: 36px 40px 32px; text-align: left; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
                                <div style="font-size: 20px; font-weight: 700; color: #0d9488; letter-spacing: 0.04em; text-transform: uppercase;">whyknot.live</div>
                                <h1 style="margin: 14px 0 0; font-size: 22px; line-height: 1.3; color: #092a28;">Place your verification token</h1>
                                <p style="margin: 10px 0 0; font-size: 15px; line-height: 1.6; color: #486664;">
                                    Claiming maker profile <strong style="color: #092a28;">${safeHandle}</strong> on <strong style="color: #092a28;">${safeDomain}</strong> using <strong style="color: #092a28;">${safeMethod}</strong>.
                                </p>
                                <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin: 20px 0 0; border-collapse: collapse; border: 1px solid #d8e7e4; border-radius: 10px;">
                                    <tbody>${rowsHtml}</tbody>
                                </table>
                                <p style="margin: 16px 0 0; font-size: 13px; line-height: 1.6; color: #486664;">
                                    Token: <code style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; color: #092a28;">${safeToken}</code>
                                </p>
                                ${resumeBlock}
                                <p style="margin: 22px 0 0; font-size: 13px; line-height: 1.6; color: #486664;">
                                    Once your token resolves, press Verify now on WhyKnot. A human reviews every claim within 48 hours.
                                </p>
                                <p style="margin: 22px 0 0; padding-top: 18px; border-top: 1px solid #d8e7e4; font-size: 12px; line-height: 1.6; color: #486664;">
                                    Did not request this claim? Ignore this email. Ownership only transfers after domain verification and manual review.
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
  `.trim()
}

export function buildClaimVerificationEmailText(input: ClaimVerificationEmailInput): string {
  const rows = methodRows(input)
    .map((row) => `${row.label}: ${row.value}`)
    .join('\n')
  const resumeLine = input.claimUrl ? `\nReturn to claim verification: ${input.claimUrl}\n` : ''
  return `
WhyKnot — verify your maker profile claim

Claiming profile ${input.makerHandle} on ${input.domain} using ${methodLabel(input.method)}.

Setup details:
${rows}

Token: ${input.token}
${resumeLine}
Once your token resolves, return to WhyKnot and press Verify now.
A human reviews every claim within 48 hours.

Did not request this claim? Ignore this email.
WhyKnot Live · hello@whyknot.live
  `.trim()
}
