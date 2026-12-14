import { Resend } from 'resend'
import { generateWaitlistWelcomeEmail, generateWaitlistWelcomeText } from '../templates/waitlist-welcome'
import { emailLogger } from './logger'
import { escapeHtml } from '../templates/newsletter-531'
import { buildExpectedValue, verificationFilePath, type ClaimMethod } from './verify-checks'
import { connectRedis, rateLimitCheck } from './redis'

/** Per-recipient outbound email throttle defaults (protects the 100/day Resend free tier). */
export const EMAIL_COOLDOWN_WINDOW_SECONDS = 5 * 60 // 5 minutes
export const EMAIL_COOLDOWN_MAX_PER_WINDOW = 1
export const EMAIL_DAILY_WINDOW_SECONDS = 24 * 60 * 60 // 24 hours
export const EMAIL_DAILY_MAX_PER_WINDOW = 3
export const MAX_EMAIL_THROTTLE_KEYS = 5_000

type LocalEmailThrottleEntry = {
  count: number
  expiresAt: number
}

const localEmailThrottleMap = new Map<string, LocalEmailThrottleEntry>()

/** Normalize recipient addresses so mixed-case or padded variants cannot bypass the throttle. */
export function normalizeEmailRecipient(email: string): string {
  return email.trim().toLowerCase()
}

function pruneLocalEmailThrottle(now: number): void {
  for (const [key, entry] of localEmailThrottleMap) {
    if (entry.expiresAt <= now) {
      localEmailThrottleMap.delete(key)
    }
  }
  if (localEmailThrottleMap.size <= MAX_EMAIL_THROTTLE_KEYS) {
    return
  }
  const snapshot = Array.from(localEmailThrottleMap.entries())
  snapshot.sort((a, b) => a[1].expiresAt - b[1].expiresAt)
  for (const [key] of snapshot) {
    localEmailThrottleMap.delete(key)
    if (localEmailThrottleMap.size <= MAX_EMAIL_THROTTLE_KEYS) {
      break
    }
  }
}

function applyLocalEmailThrottle(
  key: string,
  maxRequests: number,
  windowSeconds: number,
  now: number,
): { allowed: boolean; resetAt: number } {
  pruneLocalEmailThrottle(now)
  const entry = localEmailThrottleMap.get(key)
  const windowMs = windowSeconds * 1000
  if (!entry || entry.expiresAt <= now) {
    const expiresAt = now + windowMs
    localEmailThrottleMap.set(key, { count: 1, expiresAt })
    return { allowed: true, resetAt: expiresAt }
  }
  entry.count += 1
  return {
    allowed: entry.count <= maxRequests,
    resetAt: entry.expiresAt,
  }
}

export interface OutboundEmailThrottleResult {
  allowed: boolean
  retryAfter?: number
}

/**
 * Shared per-recipient outbound email throttle.
 * Enforces a short cooldown (1 email / 5 min) and a daily cap (3 emails / 24h) per normalized
 * recipient address. Backed by Redis when USE_REDIS_RATE_LIMIT === '1' and REDIS_URL is set,
 * with a bounded in-memory Map fallback matching middleware/security.ts.
 */
export async function checkOutboundEmailThrottle(
  recipient: string,
  options: { now?: number } = {},
): Promise<OutboundEmailThrottleResult> {
  const normalized = normalizeEmailRecipient(recipient)
  if (!normalized) {
    return { allowed: false, retryAfter: EMAIL_COOLDOWN_WINDOW_SECONDS }
  }

  const now = options.now ?? Date.now()
  const cooldownKey = `email:cooldown:${normalized}`
  const dailyKey = `email:daily:${normalized}`
  const useRedis = process.env.USE_REDIS_RATE_LIMIT === '1' && Boolean(process.env.REDIS_URL)

  if (useRedis && process.env.REDIS_URL) {
    try {
      await connectRedis(process.env.REDIS_URL)
      const cooldown = await rateLimitCheck(
        cooldownKey,
        EMAIL_COOLDOWN_MAX_PER_WINDOW,
        EMAIL_COOLDOWN_WINDOW_SECONDS,
      )
      if (!cooldown.allowed) {
        return {
          allowed: false,
          retryAfter: Math.max(1, Math.ceil((cooldown.resetAt - now) / 1000)),
        }
      }
      const daily = await rateLimitCheck(
        dailyKey,
        EMAIL_DAILY_MAX_PER_WINDOW,
        EMAIL_DAILY_WINDOW_SECONDS,
      )
      if (!daily.allowed) {
        return {
          allowed: false,
          retryAfter: Math.max(1, Math.ceil((daily.resetAt - now) / 1000)),
        }
      }
      return { allowed: true }
    } catch (error) {
      emailLogger.error('Redis outbound email throttle error, falling back to in-memory', {
        error: error instanceof Error ? error.message : 'Unknown error',
      })
    }
  }

  const cooldown = applyLocalEmailThrottle(
    cooldownKey,
    EMAIL_COOLDOWN_MAX_PER_WINDOW,
    EMAIL_COOLDOWN_WINDOW_SECONDS,
    now,
  )
  if (!cooldown.allowed) {
    return {
      allowed: false,
      retryAfter: Math.max(1, Math.ceil((cooldown.resetAt - now) / 1000)),
    }
  }

  const daily = applyLocalEmailThrottle(
    dailyKey,
    EMAIL_DAILY_MAX_PER_WINDOW,
    EMAIL_DAILY_WINDOW_SECONDS,
    now,
  )
  if (!daily.allowed) {
    return {
      allowed: false,
      retryAfter: Math.max(1, Math.ceil((daily.resetAt - now) / 1000)),
    }
  }

  return { allowed: true }
}

/** Reset the in-memory outbound email throttle map (for unit test isolation). */
export function resetOutboundEmailThrottle(): void {
  localEmailThrottleMap.clear()
}

/** Expose current in-memory key count for bounded-memory tests. */
export function getOutboundEmailThrottleSize(): number {
  return localEmailThrottleMap.size
}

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

  const throttle = await checkOutboundEmailThrottle(email)
  if (!throttle.allowed) {
    emailLogger.warn('Waitlist welcome email throttled', {
      email: normalizeEmailRecipient(email),
      retryAfter: throttle.retryAfter,
    })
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
    reason?: 'disabled' | 'no_key' | 'rate_limited' | 'rejected' | 'error'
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
    /** Internal: set when the caller already enforced checkOutboundEmailThrottle. */
    skipThrottle?: boolean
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
    if (!deps.skipThrottle) {
        const throttle = await checkOutboundEmailThrottle(args.to)
        if (!throttle.allowed) {
            emailLogger.warn('Outbound email throttled', {
                to: normalizeEmailRecipient(args.to),
                retryAfter: throttle.retryAfter,
            })
            return { ok: false, reason: 'rate_limited' }
        }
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
    deps: NewsletterSendDeps = {},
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
    }, deps)
}

/**
 * Send the double-opt-in confirm email and report what happened. The subscribe route awaits it so
 * the page can say "check your inbox" only when a mail actually left, and say "we could not send
 * it — ask again" when it did not. A failure never fails the subscription.
 */
export async function sendConfirmEmailIfEnabled(
    email: string,
    confirmUrl: string,
    deps: NewsletterSendDeps = {},
): Promise<NewsletterEmailResult> {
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
    }, deps)
    if (!result.ok) {
        emailLogger.warn('Confirm email not delivered', { email, reason: result.reason })
    }
    return result
}
