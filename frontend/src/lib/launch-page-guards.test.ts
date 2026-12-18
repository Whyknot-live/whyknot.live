/**
 * Guards for the launch detail page's own shape (Jay's screen fixes, 5 Dec 2026).
 *
 * These read the page and the stylesheet on purpose: the things being protected
 * are structural (the page must not grow back a section with nothing in it, the
 * comment box must not grow back its native grip), and a source read is the only
 * check that sees them without a browser. Runtime behaviour is covered by the
 * build and by the capture batch.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    extractCssRuleBlocks,
    readSource,
    stripAstroComments,
    stripCssComments,
    stripJsComments,
} from './guard-helpers';

const page = readSource(import.meta.url, '../pages/launches/[slug].astro');
const css = readSource(import.meta.url, '../styles/components/primitives.css');
const launchFactsSrc = readSource(import.meta.url, '../lib/launch-facts.ts');

const hasNoPlaceholderStory = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return !/hasn't pinned/.test(clean) && !/Check the discussion below/.test(clean);
};

const hidesEmptyAuditSection = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return /\{site && \(/.test(clean) && !/Evidence attaches during editorial review/.test(clean);
};

const showsVerificationOnce = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return /VerifyBadge\s+state=\{maker\.verifyState/.test(clean) && /showVerification=\{false\}/.test(clean);
};

const hasHeroAndFacts = (src: string): boolean => {
    const clean = stripAstroComments(src);
    return (
        /ScreenshotViewer/.test(clean) &&
        /class="launch-media"/.test(clean) &&
        /launchFacts\(/.test(clean) &&
        /class="launch-facts"/.test(clean)
    );
};

const matchesLaunchFactsCallShape = (fnSrc: string, pageSrc: string): boolean => {
    const cleanFn = stripJsComments(fnSrc);
    const cleanPage = stripAstroComments(pageSrc);
    const declared = cleanFn.match(/export function launchFacts\(\s*([\s\S]*?)\)\s*:\s*FactRow\[\]/);
    if (!declared) return false;
    const paramsOk =
        /launch\s*[:=]\s*[\s\S]*?,\s*site\s*[:=?][\s\S]*?,\s*formatDate\s*[:=?][\s\S]*?,\s*context\s*[:=?]/.test(
            declared[1],
        );
    return (
        paramsOk && /launchFacts\(launch, site, formatDate, \{/.test(cleanPage) && !/launchFacts\(\{/.test(cleanPage)
    );
};

const hasDesktopHeroAndFactsGrid = (cssSrc: string): boolean => {
    const clean = stripCssComments(cssSrc);
    const heroBlocks = extractCssRuleBlocks(clean, /^\.launch-hero$/);
    const factsBlocks = extractCssRuleBlocks(clean, /^\.launch-facts$/);
    const hasMobileHero = heroBlocks.some((b) => /grid-template-columns:\s*1fr;/.test(b));
    const hasDesktopHero =
        /@media \(min-width: 768px\) \{\s*\.launch-hero\s*\{\s*grid-template-columns:\s*1\.1fr 1fr;\s*\}/.test(clean);
    const hasFactsCols = factsBlocks.some((b) => /grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/.test(b));
    return hasMobileHero && hasDesktopHero && hasFactsCols;
};

const removesCommentResizeGrip = (cssSrc: string): boolean => {
    const blocks = extractCssRuleBlocks(cssSrc, /^\.comment-input$/);
    return blocks.some((b) => /resize:\s*none/.test(b)) && !blocks.some((b) => /resize:\s*(vertical|both)/.test(b));
};

describe('the launch page', () => {
    it('never prints a placeholder story sentence', () => {
        assert.strictEqual(hasNoPlaceholderStory(page), true);
    });

    it('negative control: reintroducing placeholder story copy fails the guard', () => {
        assert.strictEqual(hasNoPlaceholderStory("<p>This maker hasn't pinned a story yet.</p>"), false);
        assert.strictEqual(hasNoPlaceholderStory("<!-- hasn't pinned --><p>Real story</p>"), true);
    });

    it('hides the audit section when there is no audited site', () => {
        assert.strictEqual(hidesEmptyAuditSection(page), true);
    });

    it('negative control: rendering audit placeholder copy fails the guard', () => {
        assert.strictEqual(hidesEmptyAuditSection('<p>Evidence attaches during editorial review</p>'), false);
    });

    it('shows the maker verification once, beside the title', () => {
        assert.strictEqual(showsVerificationOnce(page), true);
    });

    it('negative control: omitting showVerification={false} fails the guard', () => {
        assert.strictEqual(showsVerificationOnce('<VerifyBadge state={maker.verifyState} /><MakerCard />'), false);
    });

    it('gives the page a hero slot and renders facts from launchFacts()', () => {
        assert.strictEqual(hasHeroAndFacts(page), true);
    });

    it('negative control: dropping launchFacts() fails the hero/facts guard', () => {
        assert.strictEqual(hasHeroAndFacts('<ScreenshotViewer /><div class="launch-media"></div>'), false);
    });

    it('calls the fact builder with the arguments it actually takes', () => {
        assert.strictEqual(matchesLaunchFactsCallShape(launchFactsSrc, page), true);
    });

    it('negative control: passing an object bag to launchFacts() fails the signature guard', () => {
        assert.strictEqual(
            matchesLaunchFactsCallShape(launchFactsSrc, 'const facts = launchFacts({ launch, site })'),
            false,
        );
    });
});

describe('the launch page CSS', () => {
    it('puts the facts beside the title on desktop and lays them out in two columns', () => {
        assert.strictEqual(hasDesktopHeroAndFactsGrid(css), true);
    });

    it('negative control: dropping the desktop 2-column hero rule fails the CSS guard', () => {
        assert.strictEqual(hasDesktopHeroAndFactsGrid('.launch-hero { grid-template-columns: 1fr; }'), false);
    });

    it('removes the native resize grip from the comment box', () => {
        assert.strictEqual(removesCommentResizeGrip(css), true);
    });

    it('negative control: resize: vertical on .comment-input fails the CSS guard', () => {
        assert.strictEqual(removesCommentResizeGrip('.comment-input { resize: vertical; }'), false);
        assert.strictEqual(
            removesCommentResizeGrip('/* .comment-input { resize: none; } */ .comment-input { resize: both; }'),
            false,
        );
    });
});
