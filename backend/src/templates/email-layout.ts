/**
 * Shared HTML email shell, brand color tokens, escaping helper, and
 * single-action card renderer used across transactional and newsletter emails.
 */

export const EMAIL_COLORS = {
    primary: '#20c5b5',
    primaryDark: '#042726',
    surface: '#ffffff',
    onSurface: '#092a28',
    onSurfaceVariant: '#486664',
    outline: 'rgba(78,104,102,0.28)',
    shellBg: '#f2fbfa',
    linkAccent: '#0aa895',
} as const

export function escapeHtml(str: string): string {
    return str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#x27;')
}

export interface EmailDocumentOptions {
    title: string
    ariaLabel?: string
    bodyHtml: string
    extraHead?: string
    preheader?: string
    aboveCardHtml?: string
    outerPadding?: string
    cardClass?: string
    cardStyle?: string
    bodyWordBreak?: boolean
    bodyFontFamily?: string
}

const DEFAULT_CARD_STYLE = `margin: 0 auto; width: 600px; max-width: 100%; background-color: ${EMAIL_COLORS.surface}; border-radius: 16px;`
const PREHEADER_PADDING = '&#847; '.repeat(10).trimEnd()

export function renderEmailDocument({
    title,
    ariaLabel,
    bodyHtml,
    extraHead,
    preheader,
    aboveCardHtml,
    outerPadding = '32px 16px',
    cardClass,
    cardStyle = DEFAULT_CARD_STYLE,
    bodyWordBreak = false,
    bodyFontFamily,
}: EmailDocumentOptions): string {
    const safeTitle = escapeHtml(title)
    const safeAriaLabel = escapeHtml(ariaLabel ?? title)
    const bodyWordBreakCss = bodyWordBreak ? ' word-break: break-word;' : ''
    const bodyFontFamilyCss = bodyFontFamily ? ` font-family: ${bodyFontFamily};` : ''
    const extraHeadBlock = extraHead ? `\n${extraHead}` : ''
    const preheaderBlock = preheader
        ? `\n        <div style="display: none;">${escapeHtml(preheader)}${PREHEADER_PADDING}</div>`
        : ''
    const aboveCardBlock = aboveCardHtml ? `\n                    ${aboveCardHtml}` : ''
    const cardClassAttr = cardClass ? ` class="${escapeHtml(cardClass)}"` : ''

    return `
<!DOCTYPE html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml">
<head>
    <meta charset="utf-8">
    <meta name="x-apple-disable-message-reformatting">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="light">
    <meta name="supported-color-schemes" content="light">
    <title>${safeTitle}</title>${extraHeadBlock}
</head>
<body style="margin: 0; padding: 0; width: 100%;${bodyWordBreakCss} -webkit-font-smoothing: antialiased; background-color: ${EMAIL_COLORS.shellBg};${bodyFontFamilyCss}">
    <div role="article" aria-roledescription="email" aria-label="${safeAriaLabel}" lang="en">${preheaderBlock}
        <table align="center" width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin: 0; padding: 0; width: 100%; background-color: ${EMAIL_COLORS.shellBg};">
            <tr>
                <td align="center" style="padding: ${outerPadding};">${aboveCardBlock}
                    <table${cardClassAttr} width="600" cellpadding="0" cellspacing="0" role="presentation" style="${cardStyle}">
${bodyHtml}
                    </table>
                </td>
            </tr>
        </table>
    </div>
</body>
</html>
    `.trim()
}

export interface SingleActionEmailOptions {
    title: string
    ariaLabel?: string
    headline: string
    intro: string
    actionUrl: string
    actionLabel: string
    /** Pre-escaped HTML for the footer (for footers containing links). */
    footerHtml?: string
    /** Plain text for the footer; escaped automatically when footerHtml is omitted. */
    footerText?: string
}

export function renderSingleActionEmail({
    title,
    ariaLabel,
    headline,
    intro,
    actionUrl,
    actionLabel,
    footerHtml,
    footerText,
}: SingleActionEmailOptions): string {
    const safeHeadline = escapeHtml(headline)
    const safeIntro = escapeHtml(intro)
    const safeActionUrl = escapeHtml(actionUrl)
    const safeActionLabel = escapeHtml(actionLabel)
    const resolvedFooterHtml = footerHtml ?? escapeHtml(footerText ?? '')

    const bodyHtml = `                        <tr>
                            <td style="padding: 40px 48px 32px; text-align: center;">
                                <div style="font-size: 28px; color: ${EMAIL_COLORS.primary}; letter-spacing: 0.02em; text-transform: uppercase;">whyknot.live</div>
                                <h1 style="margin: 16px 0 0; font-size: 26px; line-height: 1.25; color: ${EMAIL_COLORS.onSurface};">${safeHeadline}</h1>
                                <p style="margin: 12px 0 0; font-size: 15px; line-height: 1.6; color: ${EMAIL_COLORS.onSurfaceVariant};">
                                    ${safeIntro}
                                </p>
                                <p style="margin: 24px 0 0;"><a href="${safeActionUrl}" style="display: inline-block; padding: 12px 24px; font-size: 15px; font-weight: 700; color: ${EMAIL_COLORS.primaryDark}; background-color: ${EMAIL_COLORS.primary}; text-decoration: none; border-radius: 8px;">${safeActionLabel}</a></p>
                                <p style="margin: 20px 0 0; font-size: 13px; line-height: 1.6; color: ${EMAIL_COLORS.onSurfaceVariant};">
                                    Or paste this link:<br><a href="${safeActionUrl}" style="color: ${EMAIL_COLORS.linkAccent}; word-break: break-all;">${safeActionUrl}</a>
                                </p>
                                <p style="margin: 24px 0 0; padding-top: 20px; border-top: 1px solid ${EMAIL_COLORS.outline}; font-size: 12px; line-height: 1.6; color: ${EMAIL_COLORS.onSurfaceVariant};">
                                    ${resolvedFooterHtml}
                                </p>
                            </td>
                        </tr>`

    return renderEmailDocument({
        title,
        ariaLabel,
        bodyHtml,
    })
}
