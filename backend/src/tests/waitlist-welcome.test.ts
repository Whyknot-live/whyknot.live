import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
    generateWaitlistWelcomeEmail,
    generateWaitlistWelcomeText,
} from '../templates/waitlist-welcome'

function stripHtmlMarkup(html: string): string {
    return html
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<!DOCTYPE[^>]*>/gi, '')
        .replace(/<[^>]+>/g, ' ')
}

const HYPE_PHRASES = [
    /excited to have you/i,
    /working hard/i,
    /something special/i,
    /stay tuned/i,
    /exclusive previews/i,
    /on the list/i,
    /on board/i,
]

describe('Waitlist welcome email voice and typography', () => {
    it('uses declarative loop copy with zero exclamation marks or promotional hype', () => {
        const html = generateWaitlistWelcomeEmail({ email: 'reader@example.com', position: 42 })
        const text = generateWaitlistWelcomeText({ email: 'reader@example.com', position: 42 })
        const visibleHtml = stripHtmlMarkup(html)

        assert.ok(!visibleHtml.includes('!'), 'HTML copy must not contain exclamation marks')
        assert.ok(!text.includes('!'), 'plain text copy must not contain exclamation marks')

        assert.match(visibleHtml, /\bloop\b/i, 'HTML copy must use loop terminology')
        assert.match(text, /\bloop\b/i, 'plain text copy must use loop terminology')
        assert.doesNotMatch(visibleHtml, /\bwaitlist\b/i, 'HTML copy must not use user-facing waitlist wording')
        assert.doesNotMatch(text, /\bwaitlist\b/i, 'plain text copy must not use user-facing waitlist wording')

        for (const phrase of HYPE_PHRASES) {
            assert.doesNotMatch(visibleHtml, phrase, `HTML copy must not contain hype phrase ${phrase}`)
            assert.doesNotMatch(text, phrase, `plain text copy must not contain hype phrase ${phrase}`)
        }
    })

    it('uses sans-serif body typography, Bebas Neue display headings, and monospace #position', () => {
        const html = generateWaitlistWelcomeEmail({ email: 'reader@example.com', position: 42 })

        assert.match(
            html,
            /body\s*\{[^}]*font-family:\s*'Outfit',\s*system-ui,\s*-apple-system,\s*'Segoe UI',\s*Roboto,\s*'Helvetica Neue',\s*Arial,\s*sans-serif;/,
            'CSS body rule must use canonical sans-serif reading stack',
        )
        assert.doesNotMatch(
            html,
            /body\s*\{[^}]*Bebas Neue/,
            'CSS body rule must not use Bebas Neue',
        )
        assert.match(
            html,
            /<h1 style="[^"]*font-family: 'Bebas Neue', sans-serif;/,
            'display heading must keep Bebas Neue',
        )
        assert.match(
            html,
            /<p style="[^"]*font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;[^"]*font-variant-numeric: tabular-nums;[^"]*">\s*#42\s*<\/p>/,
            'queue position #42 must use system monospace stack with tabular numerals',
        )
    })

    it('omits position block when position is not provided', () => {
        const html = generateWaitlistWelcomeEmail({ email: 'reader@example.com' })
        const text = generateWaitlistWelcomeText({ email: 'reader@example.com' })

        assert.ok(!html.includes('Your position'), 'HTML must omit position block without position')
        assert.ok(!text.includes('Your position:'), 'plain text must omit position line without position')
    })

    it('escapes HTML in email address to prevent XSS', () => {
        const html = generateWaitlistWelcomeEmail({
            email: '"><script>alert(1)</script>@example.com',
            position: 7,
        })

        assert.ok(!html.includes('<script>alert(1)</script>'), 'must escape script tags in email')
        assert.ok(html.includes('&lt;script&gt;'), 'must HTML-escape angle brackets')
    })

    it('keeps email-preview.html aligned with declarative copy, sans-serif body, and monospace #42', () => {
        const previewPath = fileURLToPath(new URL('../templates/email-preview.html', import.meta.url))
        const preview = readFileSync(previewPath, 'utf8')
        const match = preview.match(/const emailHTML = `([\s\S]*?)`;/)
        assert.ok(match, 'email-preview.html must contain inline emailHTML sample')

        const sampleHtml = match[1]
        const visibleSample = stripHtmlMarkup(sampleHtml)

        assert.ok(!visibleSample.includes('!'), 'preview sample copy must not contain exclamation marks')
        assert.match(visibleSample, /\bloop\b/i, 'preview sample copy must use loop terminology')
        assert.doesNotMatch(visibleSample, /\bwaitlist\b/i, 'preview sample copy must not use waitlist wording')
        for (const phrase of HYPE_PHRASES) {
            assert.doesNotMatch(visibleSample, phrase, `preview sample must not contain hype phrase ${phrase}`)
        }
        assert.match(
            sampleHtml,
            /body\s*\{[^}]*font-family:\s*'Outfit',\s*system-ui,/,
            'preview sample body must use sans-serif stack',
        )
        assert.match(
            sampleHtml,
            /<p style="[^"]*font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace;[^"]*font-variant-numeric: tabular-nums;[^"]*">\s*#42\s*<\/p>/,
            'preview sample #42 must use system monospace stack with tabular numerals',
        )
    })
})
