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
import { readSource, stripAstroComments, stripJsComments } from './guard-helpers';

const readPage = (rel: string) => readSource(import.meta.url, `../pages/${rel}`);
const readSrc = (rel: string) => readSource(import.meta.url, `../${rel}`);

const feedback = readPage('feedback.astro');
const layout = readSrc('layouts/Layout.astro');
const contact = readPage('contact.astro');
const status = readPage('status.astro');
const sitemapPages = readSrc('lib/sitemap-pages.ts');

const hasHonestEmailUsPage = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return (
        /title="Email us \| WhyKnot"/.test(clean) &&
        !/title="Feedback/.test(clean) &&
        /eyebrow="Email us"/.test(clean) &&
        /title="Email us about what gets in the way\."/.test(clean) &&
        /email is the channel/i.test(clean) &&
        /no form on this page/i.test(clean) &&
        !/<form[\s>]/.test(clean) &&
        /<a\s+class="btn"\s+href="mailto:hello@whyknot\.live\?subject=WhyKnot%20feedback">\s*Email hello@whyknot\.live\s*<\/a>/.test(
            clean,
        ) &&
        /Nothing is sent until the message is sent there\./.test(clean) &&
        /write to hello@whyknot\.live/.test(clean) &&
        /Make it reproducible/.test(clean) &&
        /Never include passwords, verification tokens or payment card details\./.test(clean) &&
        !/within \d+\s*(hours?|days?|working days?)/i.test(clean) &&
        !/guaranteed|we (will|always) reply/i.test(clean) &&
        /class="section stage-center"/.test(clean)
    );
};

const hasEmailLinkLabels = (
    layoutSrc: string,
    contactSrc: string,
    statusSrc: string,
    sitemapSrc: string,
    feedbackSrc: string,
): boolean => {
    const cleanLayout = stripAstroComments(layoutSrc);
    const cleanContact = stripAstroComments(contactSrc);
    const cleanStatus = stripAstroComments(statusSrc);
    const cleanSitemap = stripJsComments(sitemapSrc);
    const cleanFeedback = stripAstroComments(feedbackSrc);
    return (
        /<a\s+href="\/feedback"\s+class="footer-link">\s*Email us\s*<\/a>/.test(cleanLayout) &&
        !/href="\/feedback"[^>]*>\s*Feedback\s*</.test(cleanLayout) &&
        /<a\s+href="\/feedback">\s*Email us about a problem or an idea\s*<\/a>/.test(cleanContact) &&
        !/Share product feedback/.test(cleanContact) &&
        /<a\s+href="\/feedback">\s*Email us about a problem\s*<\/a>/.test(cleanStatus) &&
        /\{ url: '\/feedback', changefreq: 'monthly', priority: '0\.4' \}/.test(cleanSitemap) &&
        !/Astro\.redirect/.test(cleanFeedback)
    );
};

describe('M22: the /feedback page is honestly an "Email us" page', () => {
    it('carries honest Email us copy, mailto CTA, no form, and no reply-time promises', () => {
        assert.strictEqual(hasHonestEmailUsPage(feedback), true);
    });

    it('negative control: pre-fix Feedback title, <form>, or reply-time guarantee fails the guard', () => {
        assert.strictEqual(
            hasHonestEmailUsPage(feedback.replace('title="Email us | WhyKnot"', 'title="Feedback | WhyKnot"')),
            false,
        );
        assert.strictEqual(hasHonestEmailUsPage(`${feedback}\n<form><textarea></textarea></form>`), false);
        assert.strictEqual(hasHonestEmailUsPage(`${feedback}\n<p>We reply within 24 hours.</p>`), false);
    });
});

describe('M22: every link to /feedback labels it as email, and the route stays consistent', () => {
    it('footer, contact, status, and sitemap all match the Email us route contract', () => {
        assert.strictEqual(hasEmailLinkLabels(layout, contact, status, sitemapPages, feedback), true);
    });

    it('negative control: reverting footer or contact link labels fails the link guard', () => {
        assert.strictEqual(
            hasEmailLinkLabels(
                layout.replace(
                    /<a href="\/feedback" class="footer-link">\s*Email us\s*<\/a>/,
                    '<a href="/feedback" class="footer-link">Feedback</a>',
                ),
                contact,
                status,
                sitemapPages,
                feedback,
            ),
            false,
        );
        assert.strictEqual(
            hasEmailLinkLabels(
                layout,
                contact.replace('Email us about a problem or an idea', 'Share product feedback'),
                status,
                sitemapPages,
                feedback,
            ),
            false,
        );
    });
});
