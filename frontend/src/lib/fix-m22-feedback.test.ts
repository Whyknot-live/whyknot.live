/**
 * AUDIT-1213 M22 (SCR-57): a page named "Feedback" offered no feedback form —
 * only instructions and a mailto button (feedback.astro:11 at HEAD 602a8df).
 *
 * Research gate (see books receipt fix-m22-feedback-build-2026-12-13.md):
 * no honest existing public sink fits anonymous site-wide feedback —
 * comments (backend/src/routes/comments.ts:178) and reviews
 * (backend/src/routes/reviews.ts:257) both require a maker session and a
 * launch/site slug; mail send is admin-only (backend/src/routes/mail.ts:635);
 * waitlist/newsletter are consent lists, not message sinks. The only real
 * sink is email to hello@whyknot.live, filed by the Cloudflare relay into
 * mail_messages and read in the admin mail panel. So the honest fix is the
 * retitle path the auditor named: the page is presented as "Email us",
 * mailto is the primary (only) channel, and every link label to /feedback
 * says email. The /feedback route itself STAYS (bookmarks, sitemap and the
 * repair-contract "real page, not a home redirect" pin stay true); no
 * redirect stub, no fake form, no new backend endpoint.
 *
 * Source guards on purpose (house pattern, fix-m8-voidcontrast.test.ts):
 * titles and labels build and typecheck fine when they lie, so only a test
 * reading the source holds them. Negative control: the pre-fix sources
 * (title="Feedback | WhyKnot", footer label "Feedback", contact label
 * "Share product feedback") fail the title/label pins below.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readPage = (rel: string) => readFileSync(new URL(`../pages/${rel}`, import.meta.url), 'utf8');
const readSrc = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const feedback = readPage('feedback.astro');
const layout = readSrc('layouts/Layout.astro');
const contact = readPage('contact.astro');
const status = readPage('status.astro');
const sitemapPages = readSrc('lib/sitemap-pages.ts');

describe('M22: the /feedback page is honestly an "Email us" page', () => {
    it('carries Email us in the document title, eyebrow and H1 — never a bare Feedback promise', () => {
        assert.match(feedback, /title="Email us \| WhyKnot"/, 'document title must be Email us, not Feedback');
        assert.doesNotMatch(feedback, /title="Feedback/, 'document title must not promise Feedback');
        assert.match(feedback, /eyebrow="Email us"/, 'eyebrow must say Email us');
        assert.match(feedback, /title="Email us about what gets in the way\."/, 'H1 must lead with Email us');
    });

    it('says email is the channel and there is no form on this page', () => {
        assert.match(feedback, /email is the channel/i, 'copy must name email as the channel');
        assert.match(feedback, /no form on this page/i, 'copy must say plainly there is no form here');
    });

    it('has no form element — nothing pretends a submission happens in-page', () => {
        assert.doesNotMatch(feedback, /<form[\s>]/, 'no <form> may exist on the retitled page');
    });

    it('makes the mailto to hello@whyknot.live the primary CTA, with the honest nothing-sent-yet note', () => {
        assert.match(
            feedback,
            /<a\s+class="btn"\s+href="mailto:hello@whyknot\.live\?subject=WhyKnot%20feedback"\s*>\s*Email hello@whyknot\.live\s*<\/a>/,
            'primary CTA must be the hello@ mailto naming the address',
        );
        assert.match(
            feedback,
            /Nothing is sent until the message is sent there\./,
            'method note must stay honest about when sending happens',
        );
        assert.match(
            feedback,
            /write to hello@whyknot\.live/,
            'fallback address must stay visible for readers with no mail app',
        );
    });

    it('keeps the reproducible-report guidance and the never-send-secrets line', () => {
        assert.match(feedback, /Make it reproducible/, 'report guidance must survive the retitle');
        assert.match(feedback, /Never include passwords, verification tokens or payment card details\./);
    });

    it('does not overpromise delivery or a reply time (hello@ delivery proof is still open, C-069)', () => {
        assert.doesNotMatch(feedback, /within \d+\s*(hours?|days?|working days?)/i, 'no reply-time promise');
        assert.doesNotMatch(feedback, /guaranteed|we (will|always) reply/i, 'no delivery/reply guarantee');
    });

    it('keeps the shared stage-center centring the M8 fix landed on this page', () => {
        assert.match(feedback, /class="section stage-center"/);
    });
});

describe('M22: every link to /feedback labels it as email, and the route stays consistent', () => {
    it('footer link says Email us (not bare Feedback)', () => {
        assert.match(layout, /<a\s+href="\/feedback"\s+class="footer-link"\s*>\s*Email us\s*<\/a>/);
        assert.doesNotMatch(layout, /href="\/feedback"[^>]*>Feedback</);
    });

    it('contact page link says email, not "Share product feedback"', () => {
        assert.match(contact, /<a href="\/feedback">Email us about a problem or an idea<\/a>/);
        assert.doesNotMatch(contact, /Share product feedback/);
    });

    it('status page link says email about a problem', () => {
        assert.match(status, /<a href="\/feedback">Email us about a problem<\/a>/);
    });

    it('the /feedback route stays listed in the sitemap (no redirect, no second route)', () => {
        assert.match(sitemapPages, /\{ url: '\/feedback', changefreq: 'monthly', priority: '0\.4' \}/);
        assert.doesNotMatch(
            feedback,
            /Astro\.redirect/,
            'the page stays a real page at /feedback, not a redirect stub',
        );
    });
});
