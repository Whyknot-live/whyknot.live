import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { auditCssText } from './style-guards';

describe('style-guards: raw border-radius literals', () => {
    it('allows token references, 0, 50%, and inherit', () => {
        const css = `
            .card-box { border-radius: var(--radius-lg); }
            .avatar { border-radius: 50%; }
            .flat { border-radius: 0; }
            .child { border-radius: inherit; }
            .sheet { border-radius: 0 0 var(--radius-lg) var(--radius-lg); }
        `;
        assert.deepEqual(auditCssText('test.css', css), []);
    });

    it('fails on raw pixel, rem, clamp(), and raw fallback radii', () => {
        const css = `
            .raw-px { border-radius: 8px; }
            .raw-rem { border-radius: 0.75rem; }
            .raw-clamp { border-radius: clamp(1rem, 2vw, 1.5rem); }
            .raw-fallback { border-radius: var(--radius-md, 10px); }
        `;
        const hits = auditCssText('test.css', css).filter((v) => v.rule === 'raw-radius');
        assert.equal(hits.length, 4);
    });
});

describe('style-guards: non-CTA pill radii', () => {
    it('allows var(--radius-full) on allowlisted CTAs and circular/track primitives', () => {
        const css = `
            .screener-btn { border-radius: var(--radius-full); }
            .pulse-dot { border-radius: var(--radius-full); }
            .wk-switch-track { border-radius: var(--radius-full); }
            .interest-meter span { border-radius: var(--radius-full); }
        `;
        assert.deepEqual(auditCssText('test.css', css), []);
    });

    it('fails when var(--radius-full) or 999px is used on a non-CTA selector', () => {
        const css = `
            .custom-chip { border-radius: var(--radius-full); }
            .custom-badge { border-radius: 999px; }
        `;
        const pillHits = auditCssText('test.css', css).filter((v) => v.rule === 'non-cta-pill');
        assert.equal(pillHits.length, 2);
    });
});

describe('style-guards: hairline borders', () => {
    it('allows 1px borders, outline focus rings, and focus-only borders', () => {
        const css = `
            .panel { border: 1px solid var(--color-border); }
            .panel:focus-visible { outline: 2px solid var(--color-outline-focus); border: 2px solid var(--color-outline-focus); }
            .quote { border-left: 1px solid var(--color-accent-300); }
        `;
        assert.deepEqual(auditCssText('test.css', css), []);
    });

    it('fails on non-focus 2px, 3px, or 4px borders (including inside @media)', () => {
        const css = `
            .thick-box { border: 2px solid var(--color-border); }
            .thick-left { border-left: 3px solid var(--color-border); }
            .thick-width { border-left-width: 4px; }
            @media (min-width: 768px) {
                .nested-thick { border-bottom: 2px solid var(--color-border); }
            }
        `;
        const hits = auditCssText('test.css', css).filter((v) => v.rule === 'thick-border');
        assert.equal(hits.length, 4);
    });
});
