import { Resend } from 'resend'
import { generateWaitlistWelcomeEmail, generateWaitlistWelcomeText } from '../templates/waitlist-welcome'
import { emailLogger } from './logger'
import { escapeHtml } from '../templates/newsletter-531'
import { buildExpectedValue, verificationFilePath, type ClaimMethod } from './verify-checks'

/**
 * Send welcome email to new waitlist subscriber using Resend
 * Optimized for free tier: 100 emails/day, 3,000 emails/month
 * 
 * @param email - Subscriber email address
 * @param position - Optional position in waitlist
 */
export async function sendWaitlistWelcomeEmail(email: string, position?: number): Promise<void> {
  // Only send if email is enabled
  if (process.env.ENABLE_EMAIL !== '1') {
    emailLogger.debug('Email disabled, skipping send', { email })
    return
  }

  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    emailLogger.warn('RESEND_API_KEY not configured, skipping email send')
    return
  }

  try {
    emailLogger.debug('Preparing welcome email', { email, position })

    const resend = new Resend(apiKey)

    // Generate email content
    const htmlContent = generateWaitlistWelcomeEmail({ email, position })
    const textContent = generateWaitlistWelcomeText({ email, position })

    // Send email with Resend
    const { data, error } = await resend.emails.send({
      from: process.env.EMAIL_FROM || 'whyknot.live <noreply@whyknot.live>',
      to: [email],
      subject: 'Welcome to whyknot.live',
      html: htmlContent,
      text: textContent,
      replyTo: process.env.EMAIL_REPLY_TO,
      tags: [
        { name: 'category', value: 'waitlist' },
        { name: 'type', value: 'welcome' }
      ],
      headers: {
        'X-Entity-Ref-ID': `waitlist-${Date.now()}`, // For tracking
      }
    })

    if (error) {
      emailLogger.error('Failed to send email via Resend', {
        email,
        error: error.message
      })
      return
    }

    emailLogger.info('Email sent successfully', {
      email,
      emailId: data?.id,
      position
    })
  } catch (err) {
    emailLogger.error('Email send error', {
      email,
      error: err instanceof Error ? err.message : 'Unknown error'
    })
    // Don't throw - email failures shouldn't break the API
  }
}

/**
 * Fire-and-forget wrapper for sending welcome emails
 * Used in API endpoints to avoid blocking the response
 */
export function sendWelcomeEmailIfEnabled(email: string, position?: number): void {
  void sendWaitlistWelcomeEmail(email, position)
}

/**
 * Public site base for links inside emails. Overridable for staging;
 * production is the canonical www host (commit c0f50b6).
 */
export function getSiteBase(): string {
  return process.env.PUBLIC_SITE_URL ?? 'https://www.whyknot.live'
}

export interface NewsletterEmailResult {
    ok: boolean
    reason?: 'disabled' | 'no_key' | 'rejected' | 'error'
    error?: string
}

/** A stalled provider must not leave a subscriber pending (or a request open) forever. */
export const NEWSLETTER_SEND_TIMEOUT_MS = 8_000

interface EmailSendResult {
    data?: { id?: string } | null
    error?: { message: string } | null
}

type EmailSend = (payload: {
    from: string
    to: string[]
    subject: string
    html: string
    text: string
    replyTo?: string
    tags: Array<{ name: string; value: string }>
}) => Promise<EmailSendResult>

/** Resolve to null after `ms`, so a provider that never answers cannot hang the caller. */
export async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), ms)
    })
    try {
        return await Promise.race([promise, timeout])
    } finally {
        if (timer) clearTimeout(timer)
    }
}

export interface NewsletterSendDeps {
    /** Injectable for tests; production builds it from RESEND_API_KEY. */
    send?: EmailSend
    timeoutMs?: number
}

/**
 * Send one transactional newsletter email (confirm or issue) via Resend.
 * Never throws — email failures must never break an API response.
 * Returns a structured result so callers can record honest send status. The send is bounded so a
 * provider that stops answering cannot leave a real subscriber pending forever.
 */
export async function sendNewsletterEmail(
    args: {
        to: string
        subject: string
        html: string
        text: string
        tags: Array<{ name: string; value: string }>
    },
    deps: NewsletterSendDeps = {},
): Promise<NewsletterEmailResult> {
    if (process.env.ENABLE_EMAIL !== '1') {
        emailLogger.debug('Email disabled, skipping newsletter send', { to: args.to })
        return { ok: false, reason: 'disabled' }
    }
    const apiKey = process.env.RESEND_API_KEY
    if (!apiKey) {
        emailLogger.warn('RESEND_API_KEY not configured, skipping newsletter send', { to: args.to })
        return { ok: false, reason: 'no_key' }
    }
    const payload = {
        from: process.env.EMAIL_FROM || 'whyknot.live <noreply@whyknot.live>',
        to: [args.to],
        subject: args.subject,
        html: args.html,
        text: args.text,
        replyTo: process.env.EMAIL_REPLY_TO,
        tags: args.tags,
    }
    const send: EmailSend = deps.send ?? ((body) => new Resend(apiKey).emails.send(body))
    const timeoutMs = deps.timeoutMs ?? NEWSLETTER_SEND_TIMEOUT_MS
    try {
        const result = await withTimeout(send(payload), timeoutMs)
        if (result === null) {
            emailLogger.error('Newsletter email send timed out', { to: args.to, timeoutMs })
            return { ok: false, reason: 'error', error: 'timeout' }
        }
        const { data, error } = result
        if (error) {
            emailLogger.error('Newsletter email rejected by Resend', { to: args.to, error: error.message })
            return { ok: false, reason: 'rejected', error: error.message }
        }
        emailLogger.info('Newsletter email sent', { to: args.to, emailId: data?.id })
        return { ok: true }
    } catch (err) {
        emailLogger.error('Newsletter email send error', {
            to: args.to,
            error: err instanceof Error ? err.message : 'Unknown error',
        })
        return { ok: false, reason: 'error', error: err instanceof Error ? err.message : 'Unknown error' }
    }
}

/** Send a copy of the existing DNS/file/meta challenge, not an email ownership check. */
export async function sendClaimVerificationEmail(
    to: string,
    claim: { makerHandle: string; domain: string; method: ClaimMethod; token: string },
): Promise<NewsletterEmailResult> {
    const expected = buildExpectedValue(claim.token)
    const instruction = claim.method === 'dns'
        ? `Add a TXT record at _whyknot.${claim.domain} with value ${expected}.`
        : claim.method === 'file'
            ? `Serve https://${claim.domain}${verificationFilePath(claim.token)} with contents ${expected}.`
            : `Add <meta name="whyknot-verify" content="${claim.token}"> to the head of https://${claim.domain}/.`
    const text = `WhyKnot domain claim for @${claim.makerHandle}\n\nDomain: ${claim.domain}\n${instruction}\n\nReturn to the claim page and select Verify now after publishing the challenge. Receiving this email does not verify ownership. A successful domain check is followed by manual review.\n\nIf this claim was not requested, ignore this email. Do not share the token.`
    return sendNewsletterEmail({
        to,
        subject: 'Your WhyKnot domain verification instructions',
        html: `<html lang="en"><body><h1>Domain verification instructions</h1><pre>${escapeHtml(text)}</pre></body></html>`,
        text,
        tags: [{ name: 'category', value: 'claim' }, { name: 'type', value: 'verification' }],
    })
}

/**
 * Send the double-opt-in confirm email and report what happened. The subscribe route awaits it so
 * the page can say "check your inbox" only when a mail actually left, and say "we could not send
 * it — ask again" when it did not. A failure never fails the subscription.
 */
export async function sendConfirmEmailIfEnabled(email: string, confirmUrl: string): Promise<NewsletterEmailResult> {
    const { buildConfirmEmailHtml, buildConfirmEmailText } = await import('../templates/newsletter-confirm')
    const result = await sendNewsletterEmail({
        to: email,
        subject: 'Confirm your WhyKnot 5-3-1 subscription',
        html: buildConfirmEmailHtml({ email, confirmUrl }),
        text: buildConfirmEmailText({ email, confirmUrl }),
        tags: [
            { name: 'category', value: 'newsletter' },
            { name: 'type', value: 'confirm' },
        ],
    })
    if (!result.ok) {
        emailLogger.warn('Confirm email not delivered', { email, reason: result.reason })
    }
    return result
}

export interface SupportTicketEmailPayload {
    ticketId: string
    name: string
    email: string
    topic: string
    subject: string
    message: string
    context?: {
        slug?: string
        reason?: string
        tier?: string
    }
}

/**
 * Notify the WhyKnot support inbox when a support ticket is created.
 * Fire-and-forget: never blocks or fails the support intake API.
 */
export function sendSupportTicketEmailIfEnabled(ticket: SupportTicketEmailPayload): void {
    const inbox = process.env.SUPPORT_EMAIL || process.env.EMAIL_REPLY_TO || 'hello@whyknot.live'
    const contextLines: string[] = []
    if (ticket.context?.slug) contextLines.push(`Listing slug: ${ticket.context.slug}`)
    if (ticket.context?.reason) contextLines.push(`Payment reason: ${ticket.context.reason}`)
    if (ticket.context?.tier) contextLines.push(`Sponsor tier: ${ticket.context.tier}`)

    const text = [
        `Ticket: ${ticket.ticketId}`,
        `Topic: ${ticket.topic}`,
        `From: ${ticket.name} <${ticket.email}>`,
        `Subject: ${ticket.subject}`,
        ...(contextLines.length ? ['', ...contextLines] : []),
        '',
        ticket.message,
    ].join('\n')

    const htmlContext = contextLines.length
        ? `<p>${contextLines.map((line) => escapeHtml(line)).join('<br/>')}</p>`
        : ''
    const html = [
        `<p><strong>Ticket:</strong> ${escapeHtml(ticket.ticketId)}</p>`,
        `<p><strong>Topic:</strong> ${escapeHtml(ticket.topic)}<br/>`,
        `<strong>From:</strong> ${escapeHtml(ticket.name)} &lt;${escapeHtml(ticket.email)}&gt;<br/>`,
        `<strong>Subject:</strong> ${escapeHtml(ticket.subject)}</p>`,
        htmlContext,
        `<pre style="white-space:pre-wrap;font-family:sans-serif">${escapeHtml(ticket.message)}</pre>`,
    ].join('')

    void (async () => {
        const result = await sendNewsletterEmail({
            to: inbox,
            subject: `[${ticket.ticketId}] [${ticket.topic}] ${ticket.subject}`,
            html,
            text,
            tags: [
                { name: 'category', value: 'support' },
                { name: 'topic', value: ticket.topic },
            ],
        })
        if (!result.ok) {
            emailLogger.warn('Support ticket email not delivered', {
                ticketId: ticket.ticketId,
                reason: result.reason,
            })
        }
    })()
}
