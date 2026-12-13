import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

// Jay's read of these two pages, 5 December 2026: "Cut to the 5 facts that are true; fold the
// rest into one 'Your rights' block. Make the TOC sticky, drop the 4 boxed cookie cards for a
// 3-row table. Link cookie page to the same section instead of duplicating."
//
// These are source guards on purpose. The container quote, the retired sections and the card
// markup all build and typecheck fine, so only a test that reads the page can hold them.

const pagesDir = new URL('../pages/', import.meta.url);
const stylesDir = new URL('../styles/components/', import.meta.url);

const privacy = readFileSync(new URL('privacy-policy.astro', pagesDir), 'utf8');
const cookies = readFileSync(new URL('cookie-policy.astro', pagesDir), 'utf8');
const pagesCss = readFileSync(new URL('pages.css', stylesDir), 'utf8');

const sectionIds = (source: string) =>
    [...source.matchAll(/<section id="([a-z-]+)" class="policy-section">/g)].map((m) => m[1]);

const tocIds = (source: string) => [...source.matchAll(/<li>\s*<a href="#([a-z-]+)">/g)].map((m) => m[1]);

describe('privacy policy: five true facts, not twelve promises', () => {
    it('has exactly five sections', () => {
        // Twelve sections today; four of them described laws the site does not answer to and
        // assurances it cannot keep (business transfers, employee training, adequacy decisions).
        assert.deepStrictEqual(sectionIds(privacy), [
            'information-we-collect',
            'how-we-use-information',
            'information-sharing',
            'data-retention',
            'your-rights',
        ]);
    });

    it('lists those same five in the table of contents, in order', () => {
        assert.deepStrictEqual(tocIds(privacy), sectionIds(privacy));
    });

    it('drops the sections that were promise, not practice', () => {
        for (const gone of [
            'international-transfers',
            'children-privacy',
            'third-party-services',
            'data-security',
            'contact-us',
            'changes',
        ]) {
            assert.strictEqual(
                privacy.includes(`id="${gone}"`),
                false,
                `${gone} is still a section; it belongs folded into Your rights or cut`,
            );
        }
        for (const line of [
            'Standard contractual clauses',
            'Employee training on data protection',
            'Adequacy decisions',
            'Business Transfers',
        ]) {
            assert.strictEqual(privacy.includes(line), false, `still claims: ${line}`);
        }
    });

    it('folds the rest into one Your rights block', () => {
        const rightsHeadings = privacy.match(/<h2[^>]*>[^<]*Rights[^<]*<\/h2>/gi) ?? [];
        assert.strictEqual(rightsHeadings.length, 1, 'exactly one rights heading');
        // GDPR and CCPA are named inside that one block, not given their own sections.
        assert.strictEqual(privacy.match(/GDPR Rights \(EU Residents\)/g), null);
        assert.strictEqual(privacy.match(/CCPA Rights \(California Residents\)/g), null);
        assert.ok(privacy.includes('privacy@whyknot.live'), 'one address to exercise them');
    });

    it('keeps the two facts a reader can check on this site', () => {
        // The count is the site's own, with no identifier on it, and preferences live in this
        // browser's local storage. Assert the facts, not a preferred word for them.
        assert.match(privacy, /own server/i, 'the count is ours, not a third party\u2019s');
        assert.match(privacy, /page[- ]view/i);
        assert.match(privacy, /no identifier|nothing that identifies/i);
        assert.match(privacy, /local storage|localStorage/i);
    });

    it('keeps the cookies section the cookie page links to', () => {
        assert.ok(sectionIds(privacy).includes('cookies') || privacy.includes('id="cookies"'));
    });
});

describe('cookie policy: three rows in a table, not four cards', () => {
    it('is a table with three rows', () => {
        assert.ok(cookies.includes('class="cookie-table"'), 'a real table, styled with the shared class');
        const names = [...cookies.matchAll(/^\s{8}name:\s*['"]([^'"]+)['"],$/gm)].map((m) => m[1]);
        assert.deepStrictEqual(names, ['Essential', 'Analytics', 'Preference storage']);
    });

    it('drops the boxed card markup', () => {
        assert.strictEqual(cookies.includes('cookie-type'), false, 'the four boxes are gone');
    });

    it('points at the privacy section instead of writing the policy twice', () => {
        assert.ok(
            cookies.includes('href="/privacy-policy#cookies"'),
            'one home for the policy language, one link to it',
        );
    });

    it('never promises a consent choice this site does not offer', () => {
        // There is no banner to accept because nothing optional is set; saying otherwise is the
        // exact kind of untrue line this rewrite is for.
        assert.strictEqual(/manage your cookie preferences/i.test(cookies), false);
    });
});

describe('the toc stays with the reader', () => {
    it('sticks while the policy scrolls', () => {
        const block = pagesCss.match(/\.toc \{([\s\S]*?)\}/);
        assert.ok(block, '.toc rule exists');
        assert.match(block![1], /position:\s*sticky/);
        assert.match(block![1], /top:\s*\d/);
    });
});
