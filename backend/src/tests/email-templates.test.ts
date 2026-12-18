import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
    EMAIL_COLORS,
    escapeHtml,
    renderEmailDocument,
    renderSingleActionEmail,
} from '../templates/email-layout'
import { buildConfirmEmailHtml } from '../templates/newsletter-confirm'
import { buildWatchAlertHtml, buildWatchConfirmHtml } from '../templates/watch-alert'
import {
    buildNewsletterHtml,
    escapeHtml as newsletterEscapeHtml,
    type NewsletterIssue,
} from '../templates/newsletter-531'
import { generateWaitlistWelcomeEmail } from '../templates/waitlist-welcome'

const APPLE_META_TAG = '<meta name="x-apple-disable-message-reformatting">'
const MISTYPED_APPLE_META = 'x-apple-disable-reformatting'

function sampleIssue(): NewsletterIssue {
    const makeEntry = (name: string) => ({
        name,
        tagline: `${name} tagline`,
        url: `https://example.com/${name.toLowerCase()}`,
    })
    return {
        number: 9,
        slug: 'issue-9',
        subject: 'Weekly Roundup & Deals',
        date: '2026-12-14',
        rising: [makeEntry('R1'), makeEntry('R2'), makeEntry('R3'), makeEntry('R4'), makeEntry('R5')],
        deals: [makeEntry('D1'), makeEntry('D2'), makeEntry('D3')],
        underdog: makeEntry('U1'),
    }
}

describe('email-layout shared helpers', () => {
    it('exports EMAIL_COLORS with the shared brand palette and re-exports escapeHtml from newsletter-531', () => {
        assert.equal(EMAIL_COLORS.primary, '#20c5b5')
        assert.equal(EMAIL_COLORS.primaryDark, '#042726')
        assert.equal(EMAIL_COLORS.surface, '#ffffff')
        assert.equal(EMAIL_COLORS.onSurface, '#092a28')
        assert.equal(EMAIL_COLORS.onSurfaceVariant, '#486664')
        assert.equal(EMAIL_COLORS.outline, 'rgba(78,104,102,0.28)')
        assert.equal(EMAIL_COLORS.shellBg, '#f2fbfa')
        assert.equal(EMAIL_COLORS.linkAccent, '#0aa895')
        assert.strictEqual(newsletterEscapeHtml, escapeHtml)
    })

    it('escapes HTML special characters in escapeHtml', () => {
        assert.equal(
            escapeHtml(`<script>alert("x" & 'y')</script>`),
            '&lt;script&gt;alert(&quot;x&quot; &amp; &#x27;y&#x27;)&lt;/script&gt;',
        )
    })
})

describe('renderEmailDocument', () => {
    it('renders the standard shell with required metadata, #f2fbfa background, and 600px card', () => {
        const html = renderEmailDocument({
            title: 'Test <Title>',
            ariaLabel: 'Aria "Label"',
            bodyHtml: '<tr><td>Hello</td></tr>',
        })
        assert.ok(html.startsWith('<!DOCTYPE html>'))
        assert.ok(html.includes(APPLE_META_TAG))
        assert.ok(!html.includes(MISTYPED_APPLE_META))
        assert.ok(html.includes('<meta name="viewport" content="width=device-width, initial-scale=1">'))
        assert.ok(html.includes('<meta name="color-scheme" content="light">'))
        assert.ok(html.includes('<meta name="supported-color-schemes" content="light">'))
        assert.ok(html.includes('<title>Test &lt;Title&gt;</title>'))
        assert.ok(html.includes('role="article"'))
        assert.ok(html.includes('aria-label="Aria &quot;Label&quot;"'))
        assert.ok(html.includes('background-color: #f2fbfa;'))
        assert.ok(html.includes('width="600"'))
        assert.ok(html.includes('padding: 32px 16px;'))
        assert.ok(html.includes('<tr><td>Hello</td></tr>'))
    })

    it('supports optional extraHead, preheader, aboveCardHtml, outerPadding, cardClass, cardStyle, and bodyWordBreak', () => {
        const html = renderEmailDocument({
            title: 'Custom',
            extraHead: '<style>.custom{color:red}</style>',
            preheader: 'Preview <script>x</script>',
            aboveCardHtml: '<p><a href="https://example.com">View online</a></p>',
            outerPadding: '24px 16px',
            cardClass: 'sm-w-full',
            cardStyle: 'margin: 0 auto; width: 600px; background-color: #ffffff; border-radius: 16px;',
            bodyWordBreak: true,
            bodyHtml: '<tr><td>Body</td></tr>',
        })
        assert.ok(html.includes('<style>.custom{color:red}</style>'))
        assert.ok(html.includes('<div style="display: none;">Preview &lt;script&gt;x&lt;/script&gt;'))
        assert.ok(!html.includes('<script>x</script>'))
        assert.ok(html.includes('View online'))
        assert.ok(html.includes('padding: 24px 16px;'))
        assert.ok(html.includes('class="sm-w-full"'))
        assert.ok(html.includes('word-break: break-word;'))
    })
})

describe('renderSingleActionEmail', () => {
    it('renders wordmark, headline, intro, CTA button, fallback link, and uniform 24px footer margin with XSS escaping', () => {
        const html = renderSingleActionEmail({
            title: 'Confirm <x>',
            headline: 'Headline <b>bold</b>',
            intro: 'Intro with <img src=x onerror=alert(1)>',
            actionUrl: 'https://www.whyknot.live/action?a=1&b=">',
            actionLabel: 'Click <here>',
            footerText: 'Footer <script>bad()</script>',
        })
        assert.ok(html.includes(APPLE_META_TAG))
        assert.ok(!html.includes(MISTYPED_APPLE_META))
        assert.ok(html.includes('whyknot.live'))
        assert.ok(html.includes('&lt;b&gt;bold&lt;/b&gt;'))
        assert.ok(!html.includes('<img src=x onerror=alert(1)>'))
        assert.ok(html.includes('https://www.whyknot.live/action?a=1&amp;b=&quot;&gt;'))
        assert.ok(html.includes('Click &lt;here&gt;'))
        assert.ok(html.includes('background-color: #20c5b5;'))
        assert.ok(html.includes('margin: 24px 0 0; padding-top: 20px; border-top: 1px solid rgba(78,104,102,0.28);'))
        assert.ok(!html.includes('<script>bad()</script>'))
        assert.ok(html.includes('Footer &lt;script&gt;bad()&lt;/script&gt;'))
    })
})

describe('single-action email templates', () => {
    it('buildConfirmEmailHtml uses the shared shell, 24px footer margin, and escapes inputs', () => {
        const html = buildConfirmEmailHtml({
            email: '"><script>alert(1)</script>@example.com',
            confirmUrl: 'https://www.whyknot.live/newsletter/confirm?token=abc&x=<y>',
        })
        assert.ok(html.includes(APPLE_META_TAG))
        assert.ok(!html.includes(MISTYPED_APPLE_META))
        assert.ok(html.includes('margin: 24px 0 0; padding-top: 20px; border-top: 1px solid rgba(78,104,102,0.28);'))
        assert.ok(!html.includes('<script>alert(1)</script>'))
        assert.ok(html.includes('https://www.whyknot.live/newsletter/confirm?token=abc&amp;x=&lt;y&gt;'))
    })

    it('buildWatchConfirmHtml emits required links, metadata, 24px footer margin, and escapes XSS', () => {
        const html = buildWatchConfirmHtml({
            email: '<script>xss</script>@example.com',
            confirmUrl: 'https://www.whyknot.live/sites/acme/watch-alerts/confirm?token=deadbeef&next=">',
        })
        assert.ok(html.includes(APPLE_META_TAG))
        assert.ok(!html.includes(MISTYPED_APPLE_META))
        assert.ok(html.includes('margin: 24px 0 0; padding-top: 20px; border-top: 1px solid rgba(78,104,102,0.28);'))
        assert.ok(!html.includes('<script>xss</script>'))
        assert.ok(html.includes('&lt;script&gt;xss&lt;/script&gt;@example.com'))
        assert.ok(html.includes('Confirm alert email'))
        assert.ok(html.includes('https://www.whyknot.live/sites/acme/watch-alerts/confirm?token=deadbeef&amp;next=&quot;&gt;'))
    })

    it('buildWatchAlertHtml emits profile + unsubscribe links, metadata, 24px footer margin, and escapes all untrusted fields', () => {
        const html = buildWatchAlertHtml({
            siteSlug: 'acme.<script>1</script>',
            siteUrl: 'https://www.whyknot.live/sites/acme?ref=">',
            unsubscribeUrl: 'https://www.whyknot.live/sites/acme/watch-alerts/unsubscribe?token=1&t=">',
            headline: 'Score changed <img src=x>',
            introLine: 'Moved from 60 to 75 <script>2</script>',
            unsubscribeKind: 'score <alerts>',
        })
        assert.ok(html.includes(APPLE_META_TAG))
        assert.ok(!html.includes(MISTYPED_APPLE_META))
        assert.ok(html.includes('margin: 24px 0 0; padding-top: 20px; border-top: 1px solid rgba(78,104,102,0.28);'))
        assert.ok(!html.includes('<script>1</script>'))
        assert.ok(!html.includes('<img src=x>'))
        assert.ok(!html.includes('<script>2</script>'))
        assert.ok(html.includes('Read the profile'))
        assert.ok(html.includes('https://www.whyknot.live/sites/acme?ref=&quot;&gt;'))
        assert.ok(html.includes('https://www.whyknot.live/sites/acme/watch-alerts/unsubscribe?token=1&amp;t=&quot;&gt;'))
        assert.ok(html.includes('Unsubscribe from score &lt;alerts&gt;'))
    })
})

describe('newsletter-531 and waitlist-welcome templates', () => {
    it('buildNewsletterHtml preserves 24px 16px outer padding, preheader, View in browser link, Sponsored labels, and avoids double-escaping', () => {
        const html = buildNewsletterHtml(sampleIssue(), {
            browserUrl: 'https://www.whyknot.live/newsletter/issue-9',
            unsubscribeUrl: 'https://www.whyknot.live/newsletter/unsubscribe?token=tok',
        })
        assert.ok(html.includes(APPLE_META_TAG))
        assert.ok(!html.includes(MISTYPED_APPLE_META))
        assert.ok(html.includes('padding: 24px 16px;'))
        assert.ok(html.includes('<title>Weekly Roundup &amp; Deals</title>'))
        assert.ok(!html.includes('&amp;amp;'))
        assert.ok(html.includes('View in browser'))
        assert.ok(html.includes('https://www.whyknot.live/newsletter/issue-9'))
        assert.ok(html.includes('https://www.whyknot.live/newsletter/unsubscribe?token=tok'))
        assert.ok(html.includes('Sponsored'))
        assert.ok(html.includes('word-break: break-word;'))
    })

    it('generateWaitlistWelcomeEmail preserves 40px 16px outer padding, Bebas Neue font, MSO conditional, position block, links, and escapes email', () => {
        const withPos = generateWaitlistWelcomeEmail({
            email: '<script>evil</script>@example.com',
            position: 42,
        })
        assert.ok(withPos.includes(APPLE_META_TAG))
        assert.ok(!withPos.includes(MISTYPED_APPLE_META))
        assert.ok(withPos.includes('padding: 40px 16px;'))
        assert.ok(withPos.includes('Bebas Neue'))
        assert.ok(withPos.includes('<!--[if mso]>'))
        assert.ok(withPos.includes('class="sm-w-full"'))
        assert.ok(withPos.includes('Your position'))
        assert.ok(withPos.includes('#42'))
        assert.ok(!withPos.includes('<script>evil</script>'))
        assert.ok(withPos.includes('&lt;script&gt;evil&lt;/script&gt;@example.com'))
        assert.ok(withPos.includes('https://www.whyknot.live/privacy-policy'))
        assert.ok(withPos.includes('https://www.whyknot.live/terms-of-service'))
        assert.ok(withPos.includes('https://www.whyknot.live'))

        const withoutPos = generateWaitlistWelcomeEmail({ email: 'maker@example.com' })
        assert.ok(!withoutPos.includes('Your position'))
    })
})
