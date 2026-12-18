/**
 * Shared site footer: four link columns in one row on desktop.
 * The old `auto-fit, minmax(150px, 1fr)` track fell 3px short of four columns
 * inside the 2fr link area, wrapping SUPPORT under PRODUCT with a dead void.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../styles/components/footer.css', import.meta.url), 'utf8');

function hasFourColumnDesktopRule(source: string): boolean {
    return /@media \(min-width: 900px\) \{\s*\.footer-links \{\s*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\);[\s\S]*?\}\s*\}/.test(source)
        && /\.footer-links \{\s*display:\s*grid;\s*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/.test(source);
}

describe('shared footer link columns', () => {
    it('lays the four link groups in one desktop row, two columns on mobile', () => {
        assert.ok(hasFourColumnDesktopRule(css), 'footer.css must define 2 columns by default and 4 columns at >=900px');
        assert.doesNotMatch(css, /auto-fit,\s*minmax\(150px/, 'the wrapping auto-fit track is gone');
    });

    it('negative control: the old auto-fit rule fails the desktop-row check', () => {
        const old = '.footer-links { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 2rem; }';
        assert.equal(hasFourColumnDesktopRule(old), false);
    });
});
