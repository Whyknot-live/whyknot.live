/**
 * Transactional verification email for maker profile domain claims.
 * Voice: Nolan minimalist — short, declarative, no puns, no emojis, no exclamation marks.
 * Includes the exact record instructions for the chosen method plus a signed 7-day resume link.
 */
import type { ClaimMethod } from '../utils/verify-checks'
import { escapeHtml } from './newsletter-531'

export interface ClaimVerificationEmailInput {
  makerHandle: string
  domain: string
  method: ClaimMethod
  token: string
  expected: string
  filePath: string
  resumeUrl: string
}

function methodLabel(method: ClaimMethod): string {
  if (method === 'dns') return 'DNS TXT record'
  if (method === 'file') return 'HTML file'
  return 'Meta tag'
}

function buildMethodRowsHtml(input: ClaimVerificationEmailInput): string {
  const expected = escapeHtml(input.expected)
  const filePath = escapeHtml(input.filePath)
  const metaTag = escapeHtml(`<meta name="whyknot-verify" content="${input.token}">`)

  if (input.method === 'dns') {
    return `
      <tr>
        <td style="padding: 10px 14px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #486664; background-color: #f9fcfc; border-bottom: 1px solid #d8e7e4; width: 120px;">Type</td>
        <td style="padding: 10px 14px; font-size: 13px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; color: #092a28; border-bottom: 1px solid #d8e7e4;">TXT</td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #486664; background-color: #f9fcfc; border-bottom: 1px solid #d8e7e4;">Host</td>
        <td style="padding: 10px 14px; font-size: 13px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; color: #092a28; border-bottom: 1px solid #d8e7e4;">@</td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #486664; background-color: #f9fcfc;">Value</td>
        <td style="padding: 10px 14px; font-size: 13px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; color: #092a28; word-break: break-all;">${expected}</td>
      </tr>
    `
  }

  if (input.method === 'file') {
    return `
      <tr>
        <td style="padding: 10px 14px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #486664; background-color: #f9fcfc; border-bottom: 1px solid #d8e7e4; width: 120px;">Path</td>
        <td style="padding: 10px 14px; font-size: 13px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; color: #092a28; border-bottom: 1px solid #d8e7e4; word-break: break-all;">${filePath}</td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #486664; background-color: #f9fcfc; border-bottom: 1px solid #d8e7e4;">Contents</td>
        <td style="padding: 10px 14px; font-size: 13px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; color: #092a28; border-bottom: 1px solid #d8e7e4; word-break: break-all;">${expected}</td>
      </tr>
      <tr>
        <td style="padding: 10px 14px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #486664; background-color: #f9fcfc;">Note</td>
        <td style="padding: 10px 14px; font-size: 13px; color: #486664;">Redirects are not followed. Serve the file at the exact path.</td>
      </tr>
    `
  }

  return `
    <tr>
      <td style="padding: 10px 14px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #486664; background-color: #f9fcfc; border-bottom: 1px solid #d8e7e4; width: 120px;">Tag</td>
      <td style="padding: 10px 14px; font-size: 13px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; color: #092a28; border-bottom: 1px solid #d8e7e4; word-break: break-all;">${metaTag}</td>
    </tr>
    <tr>
      <td style="padding: 10px 14px; font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #486664; background-color: #f9fcfc;">Location</td>
      <td style="padding: 10px 14px; font-size: 13px; color: #486664;">Homepage &lt;head&gt; served to logged-out visitors (redirect targets count).</td>
    </tr>
  `
}

function buildMethodText(input: ClaimVerificationEmailInput): string {
  if (input.method === 'dns') {
    return [
      'Method: DNS TXT record',
      'Type: TXT',
      `Host: @ (root of ${input.domain}; do not use _whyknot.${input.domain})`,
      `Value: ${input.expected}`,
      'Propagation: Minutes to 24 hours',
    ].join('\n')
  }
  if (input.method === 'file') {
    return [
      'Method: HTML file',
      `Path: ${input.filePath}`,
      `Contents: ${input.expected}`,
      'Note: Redirects are not followed. Serve the file at the exact path.',
    ].join('\n')
  }
  return [
    'Method: Meta tag',
    `Tag: <meta name="whyknot-verify" content="${input.token}">`,
    'Location: Homepage <head> served to logged-out visitors (redirect targets count).',
  ].join('\n')
}

export function buildClaimVerificationEmailHtml(input: ClaimVerificationEmailInput): string {
  const safeHandle = escapeHtml(input.makerHandle)
  const safeDomain = escapeHtml(input.domain)
  const safeToken = escapeHtml(input.token)
  const safeUrl = escapeHtml(input.resumeUrl)
  const safeMethod = escapeHtml(methodLabel(input.method))
  const methodRows = buildMethodRowsHtml(input)

  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="x-apple-disable-reformatting">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="supported-color-schemes" content="light">
  <title>Verify domain ownership for @${safeHandle}</title>
</head>
<body style="margin: 0; padding: 0; width: 100%; -webkit-font-smoothing: antialiased; background-color: #f2fbfa;">
  <div role="article" aria-roledescription="email" aria-label="Verify domain ownership for @${safeHandle}" lang="en">
    <table align="center" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin: 0; padding: 0; width: 100%; background-color: #f2fbfa;">
      <tr>
        <td align="center" style="padding: 32px 16px;">
          <table width="600" cellpadding="0" cellspacing="0" role="presentation" style="margin: 0 auto; width: 600px; max-width: 100%; background-color: #ffffff; border-radius: 16px; border: 1px solid #d8e7e4;">
            <tr>
              <td style="padding: 40px 40px 32px; text-align: left;">
                <div style="font-size: 22px; font-weight: 700; color: #20c5b5; letter-spacing: 0.02em; text-transform: uppercase;">whyknot.live</div>
                <h1 style="margin: 16px 0 0; font-size: 24px; line-height: 1.25; color: #092a28;">Verify domain ownership for @${safeHandle}.</h1>
                <p style="margin: 12px 0 0; font-size: 15px; line-height: 1.6; color: #486664;">
                  Place the verification record below on <strong style="color: #092a28;">${safeDomain}</strong> using <strong style="color: #092a28;">${safeMethod}</strong>, then resume your claim to run the live check.
                </p>
                <p style="margin: 14px 0 0; font-size: 13px; color: #486664;">
                  Token: <code style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; color: #092a28;">${safeToken}</code>
                </p>
                <table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin: 20px 0 0; border-collapse: collapse; border: 1px solid #d8e7e4; border-radius: 8px; overflow: hidden;">
                  ${methodRows}
                </table>
                <p style="margin: 24px 0 0;">
                  <a href="${safeUrl}" style="display: inline-block; padding: 12px 24px; font-size: 15px; font-weight: 700; color: #042726; background-color: #20c5b5; text-decoration: none; border-radius: 999px;">Resume claim and verify</a>
                </p>
                <p style="margin: 18px 0 0; font-size: 13px; line-height: 1.6; color: #486664;">
                  Or open this link from any device (valid for 7 days):<br>
                  <a href="${safeUrl}" style="color: #1a6994; word-break: break-all;">${safeUrl}</a>
                </p>
                <p style="margin: 24px 0 0; padding-top: 18px; border-top: 1px solid #d8e7e4; font-size: 12px; line-height: 1.6; color: #486664;">
                  Receiving this email does not verify ownership. Once your token resolves, your claim enters the manual review queue. Reviews complete within 48 hours. If you did not start this claim, ignore this email.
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
  return `
WhyKnot — verify domain ownership for @${input.makerHandle}

Domain: ${input.domain}
Token: ${input.token}

${buildMethodText(input)}

Resume your claim from any device (valid for 7 days):
${input.resumeUrl}

Receiving this email does not verify ownership. Once your token resolves, your claim enters the manual review queue. Reviews complete within 48 hours.
If you did not start this claim, ignore this email.
WhyKnot Live · hello@whyknot.live
  `.trim()
}
