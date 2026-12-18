/**
 * Shared site footer: four link columns in one row on desktop.
 * The old `auto-fit, minmax(150px, 1fr)` track fell 3px short of four columns
 * inside the 2fr link area, wrapping SUPPORT under PRODUCT with a dead void.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../styles/components/footer.css', import.meta.url), 'utf8');
const formsCss = readFileSync(new URL('../styles/components/forms.css', import.meta.url), 'utf8');

function hasFourColumnDesktopRule(source: string): boolean {
    return (
        /@media \(min-width: 900px\) \{\s*\.footer-links \{\s*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\);[\s\S]*?\}\s*\}/.test(
            source,
        ) &&
        /\.footer-links \{\s*display:\s*grid;\s*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/.test(source)
    );
}

describe('shared footer link columns', () => {
    it('lays the four link groups in one desktop row, two columns on mobile', () => {
        assert.ok(
            hasFourColumnDesktopRule(css),
            'footer.css must define 2 columns by default and 4 columns at >=900px',
        );
        assert.doesNotMatch(css, /auto-fit,\s*minmax\(150px/, 'the wrapping auto-fit track is gone');
    });

    it('negative control: the old auto-fit rule fails the desktop-row check', () => {
        const old =
            '.footer-links { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 2rem; }';
        assert.equal(hasFourColumnDesktopRule(old), false);
    });

    it('mobile footer newsletter input keeps its 48px height full-width with Subscribe below', () => {
        const mobile = formsCss.match(/@media \(max-width: 768px\) \{([\s\S]*?)\n\}/)?.[1] ?? '';
        const input = mobile.match(/\.newsletter-form \.newsletter-input \{([^}]*)\}/)?.[1] ?? '';
        assert.match(input, /flex:\s*0 0 auto/, 'column flex must not collapse the input via flex:1');
        assert.match(input, /width:\s*100%/, 'input spans the footer column');
        assert.match(input, /height:\s*var\(--space-12\)/, 'input keeps the 48px target height');
        assert.match(mobile, /\.newsletter-form \{\s*flex-direction:\s*column;/, 'Subscribe stacks under the input');
        assert.match(
            mobile,
            /\.newsletter-form \.newsletter-button \{[^}]*width:\s*100%/,
            'Subscribe button is full-width',
        );
    });

    it('negative control: a mobile column input without flex-basis reset is caught', () => {
        const fixture = '.newsletter-form { flex-direction: column; } .newsletter-form .newsletter-input { flex: 1; }';
        const mobile = fixture;
        const input = mobile.match(/\.newsletter-form \.newsletter-input \{([^}]*)\}/)?.[1] ?? '';
        assert.doesNotMatch(input, /flex:\s*0 0 auto/);
    });
});
