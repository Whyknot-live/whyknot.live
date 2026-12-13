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
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../pages/launches/[slug].astro', import.meta.url), 'utf8');
const css = readFileSync(new URL('../styles/components/primitives.css', import.meta.url), 'utf8');

describe('the launch page', () => {
    it('never prints a placeholder story sentence', () => {
        assert.doesNotMatch(page, /hasn't pinned/);
        assert.doesNotMatch(page, /Check the discussion below/);
    });

    it('hides the audit section when there is no audited site', () => {
        assert.match(page, /\{site && \(/);
        assert.doesNotMatch(page, /Evidence attaches during editorial review/);
    });

    it('shows the maker verification once, beside the title', () => {
        // The badge beside the name stays; the copy inside MakerCard is switched off.
        assert.match(page, /VerifyBadge\s+state=\{maker\.verifyState/);
        assert.match(page, /showVerification=\{false\}/);
    });

    it('gives the page a hero slot', () => {
        assert.match(page, /ScreenshotViewer/);
        assert.match(page, /class="launch-media"/);
    });

    it('renders facts from the fact builder, not from an inline list', () => {
        assert.match(page, /launchFacts\(/);
        assert.match(page, /class="launch-facts"/);
    });

    it('calls the fact builder with the arguments it actually takes', () => {
        // tsc does not type the frontmatter of an .astro file and the build still
        // passes, so a wrong call shape here fails only at runtime. This is the
        // one check that sees it: the same argument list the exported function
        // declares (launch, site, formatDate).
        const fn = readFileSync(new URL('../lib/launch-facts.ts', import.meta.url), 'utf8');
        const declared = fn.match(/export function launchFacts\(\s*([\s\S]*?)\)\s*:\s*FactRow\[\]/);
        assert.ok(declared, 'launchFacts is not exported with a return type');
        // The names, not their comma count: a count is fooled both ways. A default value or a
        // nested generic adds a colon and false-reds, while a renamed third parameter still
        // leaves three and lets the drift through. Pin the names in the order the page
        // passes them (the 4th, context, carries the week/maker facts the page derives).
        // A change to a parameter's *type* stays a tsc problem in launch-facts.ts
        // itself (it calls formatDate and reads the picks), so it is not this guard's job.
        assert.match(
            declared[1],
            /launch\s*[:=]\s*[\s\S]*?,\s*site\s*[:=?][\s\S]*?,\s*formatDate\s*[:=?][\s\S]*?,\s*context\s*[:=?]/,
            `launchFacts must declare launch, site, formatDate then context; found "${declared[1].trim()}"`,
        );
        assert.match(page, /launchFacts\(launch, site, formatDate, \{/);
        assert.doesNotMatch(page, /launchFacts\(\{/);
    });
});

describe('the launch page CSS', () => {
    it('puts the facts beside the title on desktop', () => {
        assert.match(css, /\.launch-hero\s*\{[^}]*grid-template-columns:\s*1fr;/);
        assert.match(
            css,
            /@media \(min-width: 768px\) \{\s*\.launch-hero\s*\{\s*grid-template-columns:\s*1\.1fr 1fr;\s*\}/,
        );
    });

    it('lays the facts out in two columns', () => {
        assert.match(css, /\.launch-facts\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
    });

    it('removes the native resize grip from the comment box', () => {
        assert.match(css, /\.comment-input\s*\{[^}]*resize:\s*none/);
        assert.doesNotMatch(css, /\.comment-input\s*\{[^}]*resize:\s*(vertical|both)/);
    });
});
