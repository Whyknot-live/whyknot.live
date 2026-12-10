/**
 * Transactional email for maker-claim verification.
 * Includes the verification token, exact placement instructions for the chosen
 * method (DNS TXT, HTML file, or meta tag), and a resume link back to /maker/claim.
 */
import { escapeHtml } from './newsletter-531'
import {
  buildExpectedValue,
  verificationFilePath,
  type ClaimMethod,
} from '../utils/verify-checks'

export interface ClaimVerificationEmailInput {
  makerHandle: string
  domain: string
  method: ClaimMethod
  token: string
  resumeUrl: string
}

function methodLabel(method: ClaimMethod): string {
  if (method === 'dns') return 'DNS TXT record'
  if (method === 'file') return 'HTML verification file'
  return 'Homepage meta tag'
}

function buildInstructionRowsHtml(method: ClaimMethod, token: string): string {
  const expected = escapeHtml(buildExpectedValue(token))
  const filePath = escapeHtml(verificationFilePath(token))
  const metaTag = escapeHtml(`<meta name="whyknot-verify" content="${token}">`)

  if (method === 'dns') {
    return `
      <tr>
        <td style="padding: 10px 12px; font-size: 13px; font-weight: 600; color: #486664; background-color: #f9fcfb; border-bottom: 1px solid #cfe4e2; width: 120px;">Type</td>
        <td style="padding: 10px 12px; font-size: 13px; font-family: monospace; color: #092a28; border-bottom: 1px solid #cfe4e2;">TXT</td>
      </tr>
      <tr>
        <td style="padding: 10px 12px; font-size: 13px; font-weight: 600; color: #486664; background-color: #f9fcfb; border-bottom: 1px solid #cfe4e2;">Host</td>
        <td style="padding: 10px 12px; font-size: 13px; font-family: monospace; color: #092a28; border-bottom: 1px solid #cfe4e2;">@</td>
      </tr>
      <tr>
        <td style="padding: 10px 12px; font-size: 13px; font-weight: 600; color: #486664; background-color: #f9fcfb; border-bottom: 1px solid #cfe4e2;">Value</td>
        <td style="padding: 10px 12px; font-size: 13px; font-family: monospace; color: #092a28; word-break: break-all; border-bottom: 1px solid #cfe4e2;">${expected}</td>
      </tr>
      <tr>
        <td style="padding: 10px 12px; font-size: 13px; font-weight: 600; color: #486664; background-color: #f9fcfb;">Propagation</td>
        <td style="padding: 10px 12px; font-size: 13px; color: #092a28;">Minutes to 24 hours</td>
      </tr>
    `
  }

  if (method === 'file') {
    return `
      <tr>
        <td style="padding: 10px 12px; font-size: 13px; font-weight: 600; color: #486664; background-color: #f9fcfb; border-bottom: 1px solid #cfe4e2; width: 120px;">Path</td>
        <td style="padding: 10px 12px; font-size: 13px; font-family: monospace; color: #092a28; word-break: break-all; border-bottom: 1px solid #cfe4e2;">${filePath}</td>
      </tr>
      <tr>
        <td style="padding: 10px 12px; font-size: 13px; font-weight: 600; color: #486664; background-color: #f9fcfb; border-bottom: 1px solid #cfe4e2;">Contents</td>
        <td style="padding: 10px 12px; font-size: 13px; font-family: monospace; color: #092a28; word-break: break-all; border-bottom: 1px solid #cfe4e2;">${expected}</td>
      </tr>
      <tr>
        <td style="padding: 10px 12px; font-size: 13px; font-weight: 600; color: #486664; background-color: #f9fcfb;">Note</td>
        <td style="padding: 10px 12px; font-size: 13px; color: #092a28;">Redirects are not followed: serve the file at the exact path.</td>
      </tr>
    `
  }

  return `
    <tr>
      <td style="padding: 10px 12px; font-size: 13px; font-weight: 600; color: #486664; background-color: #f9fcfb; border-bottom: 1px solid #cfe4e2; width: 120px;">Tag</td>
      <td style="padding: 10px 12px; font-size: 13px; font-family: monospace; color: #092a28; word-break: break-all; border-bottom: 1px solid #cfe4e2;">${metaTag}</td>
    </tr>
    <tr>
      <td style="padding: 10px 12px; font-size: 13px; font-weight: 600; color: #486664; background-color: #f9fcfb; border-bottom: 1px solid #cfe4e2;">Location</td>
      <td style="padding: 10px 12px; font-size: 13px; color: #092a28; border-bottom: 1px solid #cfe4e2;">Homepage &lt;head&gt; served to logged-out visitors</td>
    </tr>
    <tr>
      <td style="padding: 10px 12px; font-size: 13px; font-weight: 600; color: #486664; background-color: #f9fcfb;">Note</td>
      <td style="padding: 10px 12px; font-size: 13px; color: #092a28;">Keep it in place while your claim is reviewed.</td>
    </tr>
  `
}

function buildInstructionText(method: ClaimMethod, token: string): string {
  const expected = buildExpectedValue(token)
  if (method === 'dns') {
    return [
      'Type: TXT',
      'Host: @',
      `Value: ${expected}`,
      'Propagation: Minutes to 24 hours',
    ].join('\n')
  }
  if (method === 'file') {
    return [
      `Path: ${verificationFilePath(token)}`,
      `Contents: ${expected}`,
      'Note: Redirects are not followed — serve the file at the exact path.',
    ].join('\n')
  }
  return [
    `Tag: <meta name="whyknot-verify" content="${token}">`,
    'Location: Homepage <head> served to logged-out visitors',
  ].join('\n')
}

export function buildClaimVerificationEmailHtml({
  makerHandle,
  domain,
  method,
  token,
  resumeUrl,
}: ClaimVerificationEmailInput): string {
  const safeHandle = escapeHtml(makerHandle)
  const safeDomain = escapeHtml(domain)
  const safeToken = escapeHtml(token)
  const safeUrl = escapeHtml(resumeUrl)
  const safeMethod = escapeHtml(methodLabel(method))
  const rowsHtml = buildInstructionRowsHtml(method, token)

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
          <table width="600" cellpadding="0" cellspacing="0" role="presentation" style="margin: 0 auto; width: 600px; max-width: 100%; background-color: #ffffff; border-radius: 16px; border: 1px solid #cfe4e2;">
            <tr>
              <td style="padding: 36px 40px 32px;">
                <div style="font-size: 24px; color: #20c5b5; letter-spacing: 0.02em; text-transform: uppercase; font-weight: 700;">whyknot.live</div>
                <h1 style="margin: 16px 0 0; font-size: 24px; line-height: 1.25; color: #092a28;">Place your verification token</h1>
                <p style="margin: 12px 0 0; font-size: 15px; line-height: 1.6; color: #486664;">
                  You started a maker profile claim for <strong style="color: #092a28;">@${safeHandle}</strong> on <strong style="color: #092a28;">${safeDomain}</strong> using <strong style="color: #092a28;">${safeMethod}</strong>.
                </p>
                <p style="margin: 16px 0 8px; font-size: 13px; color: #486664;">
                  Token: <code style="font-family: monospace; color: #092a28; background-color: #f2fbfa; padding: 2px 6px; border-radius: 4px;">${safeToken}</code>
                </p>
                <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin: 12px 0 24px; border-collapse: collapse; border: 1px solid #cfe4e2; border-radius: 8px;">
                  ${rowsHtml}
                </table>
                <p style="margin: 0 0 20px;">
                  <a href="${safeUrl}" style="display: inline-block; padding: 12px 24px; font-size: 15px; font-weight: 700; color: #042726; background-color: #20c5b5; text-decoration: none; border-radius: 999px;">Resume verification</a>
                </p>
                <p style="margin: 0; font-size: 13px; line-height: 1.6; color: #486664;">
                  Or open this link:<br><a href="${safeUrl}" style="color: #1a6994; word-break: break-all;">${safeUrl}</a>
                </p>
                <p style="margin: 24px 0 0; padding-top: 20px; border-top: 1px solid #cfe4e2; font-size: 12px; line-height: 1.6; color: #486664;">
                  Once your token resolves, a human reviews your claim within 48 hours. Didn't request this? Ignore this email.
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

export function buildClaimVerificationEmailText({
  makerHandle,
  domain,
  method,
  token,
  resumeUrl,
}: ClaimVerificationEmailInput): string {
  return [
    `WhyKnot — verify your maker claim for @${makerHandle}`,
    '',
    `Domain: ${domain}`,
    `Method: ${methodLabel(method)}`,
    `Token: ${token}`,
    '',
    'Placement instructions:',
    buildInstructionText(method, token),
    '',
    `Resume verification: ${resumeUrl}`,
    '',
    'Once your token resolves, a human reviews your claim within 48 hours.',
    "Didn't request this? Ignore this email.",
  ].join('\n')
}
