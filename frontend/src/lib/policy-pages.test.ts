import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractCssRuleBlocks, readSource, stripAstroComments, stripCssComments } from './guard-helpers';

// Jay's read of these two pages, 5 December 2026: "Cut to the 5 facts that are true; fold the
// rest into one 'Your rights' block. Make the TOC sticky, drop the 4 boxed cookie cards for a
// 3-row table. Link cookie page to the same section instead of duplicating."
//
// These are source guards on purpose. The container quote, the retired sections and the card
// markup all build and typecheck fine, so only a test that reads the page can hold them.

const privacy = readSource(import.meta.url, '../pages/privacy-policy.astro');
const cookies = readSource(import.meta.url, '../pages/cookie-policy.astro');
const pagesCss = readSource(import.meta.url, '../styles/components/pages.css');

const EXPECTED_SECTIONS = [
    'information-we-collect',
    'how-we-use-information',
    'information-sharing',
    'data-retention',
    'your-rights',
];

const RETIRED_SECTIONS = [
    'international-transfers',
    'children-privacy',
    'third-party-services',
    'data-security',
    'contact-us',
    'changes',
];

const RETIRED_CLAIMS = [
    'Standard contractual clauses',
    'Employee training on data protection',
    'Adequacy decisions',
    'Business Transfers',
];

const sectionIds = (source: string) =>
    [...stripAstroComments(source).matchAll(/<section id="([a-z-]+)" class="policy-section">/g)].map((m) => m[1]);

const tocIds = (source: string) =>
    [...stripAstroComments(source).matchAll(/<li>\s*<a href="#([a-z-]+)">/g)].map((m) => m[1]);

const hasFiveHonestPrivacySections = (source: string): boolean => {
    const clean = stripAstroComments(source);
    const ids = sectionIds(clean);
    const tocs = tocIds(clean);
    if (JSON.stringify(ids) !== JSON.stringify(EXPECTED_SECTIONS)) return false;
    if (JSON.stringify(tocs) !== JSON.stringify(ids)) return false;
    if (RETIRED_SECTIONS.some((gone) => clean.includes(`id="${gone}"`))) return false;
    if (RETIRED_CLAIMS.some((line) => clean.includes(line))) return false;
    const rightsHeadings = clean.match(/<h2[^>]*>[^<]*Rights[^<]*<\/h2>/gi) ?? [];
    return (
        rightsHeadings.length === 1 &&
        !/GDPR Rights \(EU Residents\)/.test(clean) &&
        !/CCPA Rights \(California Residents\)/.test(clean) &&
        clean.includes('privacy@whyknot.live') &&
        /own server/i.test(clean) &&
        /page[- ]view/i.test(clean) &&
        /no identifier|nothing that identifies/i.test(clean) &&
        /local storage|localStorage/i.test(clean) &&
        (ids.includes('cookies') || clean.includes('id="cookies"'))
    );
};

const hasThreeRowCookieTable = (source: string): boolean => {
    const clean = stripAstroComments(source);
    const names = [...clean.matchAll(/^\s{8}name:\s*['"]([^'"]+)['"],$/gm)].map((m) => m[1]);
    return (
        clean.includes('class="cookie-table"') &&
        JSON.stringify(names) === JSON.stringify(['Essential', 'Analytics', 'Preference storage']) &&
        !clean.includes('cookie-type') &&
        clean.includes('href="/privacy-policy#cookies"') &&
        !/manage your cookie preferences/i.test(clean)
    );
};

const hasStickyToc = (css: string): boolean => {
    const blocks = extractCssRuleBlocks(stripCssComments(css), /^\.toc$/);
    return blocks.some((body) => /position:\s*sticky/.test(body) && /top:\s*\d/.test(body));
};

describe('privacy policy: five true facts, not twelve promises', () => {
    it('has exactly five sections matching the TOC, drops retired promises, and keeps verifiable facts', () => {
        assert.strictEqual(hasFiveHonestPrivacySections(privacy), true);
    });

    it('negative control: restoring a retired section or untrue claim fails the privacy guard', () => {
        assert.strictEqual(
            hasFiveHonestPrivacySections(`${privacy}\n<p>Standard contractual clauses apply.</p>`),
            false,
        );
        assert.strictEqual(
            hasFiveHonestPrivacySections(
                `${privacy}\n<section id="international-transfers" class="policy-section"></section>`,
            ),
            false,
        );
    });
});

describe('cookie policy: three rows in a table, not four cards', () => {
    it('is a 3-row table with no boxed cards, links to /privacy-policy#cookies, and offers no fake consent banner', () => {
        assert.strictEqual(hasThreeRowCookieTable(cookies), true);
    });

    it('negative control: restoring cookie-type cards or consent preference copy fails the cookie guard', () => {
        assert.strictEqual(hasThreeRowCookieTable(`${cookies}\n<div class="cookie-type"></div>`), false);
        assert.strictEqual(hasThreeRowCookieTable(`${cookies}\n<p>Manage your cookie preferences</p>`), false);
    });
});

describe('the toc stays with the reader', () => {
    it('sticks while the policy scrolls', () => {
        assert.strictEqual(hasStickyToc(pagesCss), true);
    });

    it('negative control: non-sticky .toc rule fails the sticky TOC guard', () => {
        assert.strictEqual(hasStickyToc('.toc { position: static; }'), false);
    });
});
