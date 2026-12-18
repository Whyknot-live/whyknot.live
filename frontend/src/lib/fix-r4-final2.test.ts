/**
 * AUDIT-1213 step-6 confirmation round 4 — final two screens (SCR-37, SCR-41):
 * source `screen-audits/rescore3-partB.md`.
 *
 * - SCR-37 search excerpts (5/10): measured page chrome now lands MID-window
 *   ("…A acme.test Website·Design·Verified·2026-12-10 Acme Studio. A tiny
 *   studio site…", rows 5–12) where the R3 leading-segment strip never
 *   reaches, and every excerpt is clamped to one line. The strip must
 *   remove measured chrome segments (badge runs carrying Verified / an ISO
 *   date / Editor's Pick, screenshot-placeholder phrases, "New <date>"
 *   stamps) wherever they occur in a plain segment — marks untouched —
 *   while genuine sentences containing those words survive. Excerpts clamp
 *   to two lines; titles still never truncate. The home row's meta line was
 *   a bare "/" — the root path takes an honest data-derived label instead.
 * - SCR-41 newsletter archive (5/10): the R3 centred 36rem column is the
 *   designed single-issue state and leaves ~55% of the width void, with the
 *   heading on a different edge. With exactly one issue the card becomes a
 *   full-width feature (existing fields only), subscribe aligns to the same
 *   container edge as heading and card; multi-issue grid unchanged. The
 *   "Read issue" link used --color-accent-600 in both themes (2.31:1 on the
 *   dark surface, computed below); it takes a dark twin passing >= 4.5:1.
 *
 * RED first per seam; negative controls mimic the R3 behaviour and must
 * fail the same assertions.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const search = read('pages/search/index.astro');
const newsletterIndex = read('pages/newsletter/index.astro');
const tokens = read('styles/tokens.css');

interface Segment {
    text: string;
    mark: boolean;
}

function loadExcerptSegments(pageSource: string): (raw: unknown) => Segment[] {
    const start = pageSource.indexOf('/* excerptSegments:start */');
    const end = pageSource.indexOf('/* excerptSegments:end */');
    assert.ok(start >= 0 && end > start, 'search page must keep the excerptSegments helper between its markers');
    const body = pageSource.slice(start, end);
    const fn = new Function(`${body}\nreturn excerptSegments;`)() as (raw: unknown) => Segment[];
    assert.equal(typeof fn, 'function', 'extracted excerptSegments must be a function');
    return fn;
}

const excerptSegments = loadExcerptSegments(search);
const painted = (segments: Segment[]) => segments.map((seg) => seg.text).join('');
const marks = (segments: Segment[]) => segments.filter((seg) => seg.mark).map((seg) => seg.text);

describe('SCR-37 search: measured chrome stripped mid-window, marks preserved', () => {
    it('strips the auditor rows-5–12 badge run mid-window before the marked match', () => {
        // rescore3 frame text: "…A acme.test Website·Design·Verified·2026-12-10 Acme Studio. A tiny studio site…"
        const segments = excerptSegments(
            '…A acme.test Website·Design·Verified·2026-12-10 <mark>Acme</mark> Studio. A tiny studio site for makers',
        );
        assert.equal(painted(segments), '…A acme.test Acme Studio. A tiny studio site for makers');
        assert.deepEqual(marks(segments), ['Acme'], 'the matched word stays a mark segment');
    });

    it('strips a badge run in the trailing plain segment after genuine prose and a mark', () => {
        const segments = excerptSegments(
            'A tiny <mark>studio</mark> site. Website·Design·Verified·2026-12-10 Acme Studio reopens',
        );
        assert.equal(painted(segments), 'A tiny studio site. Acme Studio reopens');
        assert.deepEqual(marks(segments), ['studio']);
    });

    it('strips placeholder phrases and "New <date>" stamps mid-window in chain', () => {
        assert.equal(
            painted(
                excerptSegments(
                    'Our board this week. No screenshot captured yet <mark>Acme</mark> Studio joins the list',
                ),
            ),
            'Our board this week. Acme Studio joins the list',
            'full placeholder phrase before the mark is tile chrome, not prose',
        );
        assert.equal(
            painted(
                excerptSegments(
                    '…week No screenshot captured yet Website·Design·Verified·2026-12-10 <mark>Acme</mark> Studio',
                ),
            ),
            '…week Acme Studio',
            'placeholder phrase + badge run chained mid-window both go',
        );
        assert.equal(
            painted(excerptSegments('previous card ends here captured yet New Dec 13, 2026 <mark>Acme</mark> Studio')),
            'previous card ends here Acme Studio',
            'placeholder tail + dated stamp before the next card name go mid-window',
        );
    });

    it('never touches mark segments, even when the mark itself is a chrome word', () => {
        const segments = excerptSegments('<mark>Verified</mark> picks updated weekly on our board');
        assert.equal(painted(segments), 'Verified picks updated weekly on our board');
        assert.deepEqual(marks(segments), ['Verified'], 'a genuine matched word stays painted as a mark');
    });

    it('leaves genuine sentences containing the chrome words untouched mid-excerpt', () => {
        assert.equal(
            painted(
                excerptSegments(
                    'Independent checks <mark>verified</mark> this studio on 2026-12-10 and rated it highly',
                ),
            ),
            'Independent checks verified this studio on 2026-12-10 and rated it highly',
            'spaced "verified" + a bare ISO date in prose is content, not a badge run',
        );
        assert.equal(
            painted(excerptSegments('Our editors say no screenshot yet for brand-new sites, which is fine')),
            'Our editors say no screenshot yet for brand-new sites, which is fine',
            '"no screenshot yet" continuing into lowercase prose is a genuine sentence',
        );
        assert.equal(
            painted(excerptSegments('The preview was captured yet the colours still felt flat to us')),
            'The preview was captured yet the colours still felt flat to us',
            '"captured yet" continuing into lowercase prose survives',
        );
        assert.equal(
            painted(excerptSegments('Filed under Picks·Design·Illustration for <mark>makers</mark> everywhere')),
            'Filed under Picks·Design·Illustration for makers everywhere',
            'a pilcrow run without Verified/date/Editor marker is content',
        );
    });

    it('keeps the R3 genuine-start pins green (capital-Yet, New-without-date, yet later)', () => {
        assert.equal(
            painted(excerptSegments('Yet another <mark>launch</mark> ships weekly')),
            'Yet another launch ships weekly',
        );
        assert.equal(
            painted(excerptSegments('New tools for <mark>makers</mark> who ship')),
            'New tools for makers who ship',
        );
        assert.equal(
            painted(excerptSegments('Acme <mark>Studio</mark> yet again wins the week')),
            'Acme Studio yet again wins the week',
        );
    });

    it('negative control: the R3 leading-only strip leaves the mid-window run painted', () => {
        const r3Leads = [/^skip to main content\b[.\s…·—-]*/i, /^main content\b[.\s…·—-]*/i, /^content\s+/];
        const stripR3 = (text: string) => {
            let out = text;
            for (const lead of r3Leads) out = out.replace(lead, '');
            const run = /^[\p{L}0-9][\p{L}0-9'’-]*(?:·[\p{L}0-9][\p{L}0-9'’-]*)+[.\s]*/u.exec(out);
            if (run && /\bVerified\b|\d{4}-\d{2}-\d{2}/.test(run[0])) out = out.slice(run[0].length);
            return out;
        };
        const midWindow = '…A acme.test Website·Design·Verified·2026-12-10 Acme Studio';
        assert.ok(
            stripR3(midWindow).includes('Website·Design·Verified'),
            'R3 strip leaves the mid-window run (the defect)',
        );
        assert.ok(
            !painted(excerptSegments(`${midWindow.replace('Acme', '<mark>Acme</mark>')}`)).includes('Verified·2026'),
        );
    });
});

describe('SCR-37 search: two-line excerpts, root-path meta label', () => {
    it('clamps excerpts to two lines so the deciding text survives', () => {
        assert.match(
            search,
            /\.search-result-excerpt\s*\{[^}]*-webkit-line-clamp:\s*2/,
            'excerpt clamp is two lines (SCR-37 R4 deliberate update of the R3/B1 one-line pin)',
        );
        assert.doesNotMatch(
            search,
            /\.search-result-excerpt\s*\{[^}]*-webkit-line-clamp:\s*1[;\s}]/,
            'the one-line clamp truncating every result is gone',
        );
    });

    it('never clamps the title (names still cannot truncate)', () => {
        const titleRule = /\.search-result-title\s*\{[^}]*\}/.exec(search)?.[0] ?? '';
        assert.ok(titleRule.length > 0, 'title rule present');
        assert.ok(!titleRule.includes('line-clamp'), 'title rule carries no clamp');
    });

    it('gives the root path an honest meta label instead of a bare "/"', () => {
        assert.match(
            search,
            /meta\.textContent\s*=\s*item\.url === '\/' \? 'Home · \/' : item\.url/,
            'root path meta is labelled from the path itself (never an invented title); other rows keep their URL',
        );
        assert.doesNotMatch(
            search,
            /meta\.textContent = item\.url;/,
            'bare URL assignment paints "/" for the home row',
        );
    });
});

describe('SCR-41 newsletter archive: single issue is a full-width feature, one edge', () => {
    it('drops the centred 36rem column and the centred subscribe block at count=1', () => {
        assert.doesNotMatch(
            newsletterIndex,
            /max-width:\s*36rem/,
            'the capped centred column (the designed void) is gone',
        );
        assert.doesNotMatch(
            newsletterIndex,
            /margin-inline:\s*auto/,
            'nothing centres inside the container, so heading, card and subscribe share the container edge',
        );
    });

    it('renders the one issue as a full-width feature card laid out across', () => {
        assert.match(newsletterIndex, /issues\.length === 1/, 'single-issue branch stays explicit');
        assert.match(newsletterIndex, /newsletter-feature-card/, 'the single card carries the feature treatment');
        assert.match(
            newsletterIndex,
            /\.newsletter-feature-card\s*\{[^}]*flex-direction:\s*row/,
            'feature card lays meta/intro across against the Read issue link (existing fields only)',
        );
    });

    it('keeps the multi-issue grid and subscribe branch unchanged', () => {
        assert.match(
            newsletterIndex,
            /data-cols=\{issues\.length === 1 \? '1' : '2'\}/,
            'multi-issue columns still follow the count',
        );
        assert.match(
            newsletterIndex,
            /style="margin-top: var\(--space-8\); max-width: 440px"/,
            'subscribe block keeps its measure on the shared container edge (multi-issue unchanged)',
        );
        assert.match(newsletterIndex, /issue\.intro/, 'the issue intro (its own content) still renders');
    });

    it('keeps heading, card and subscribe on one alignment edge at count=1', () => {
        const headingAt = newsletterIndex.indexOf('<SectionHeader');
        const seamAt = newsletterIndex.indexOf('issues.length === 1');
        assert.ok(
            headingAt >= 0 && seamAt > headingAt,
            'heading block sits at the container edge before the archive seam',
        );
        const subscribeAt = newsletterIndex.indexOf('id="subscribe"');
        const subscribeStyle = newsletterIndex.slice(Math.max(0, subscribeAt - 200), subscribeAt);
        assert.match(
            subscribeStyle,
            /style="margin-top: var\(--space-8\); max-width: 440px"/,
            'subscribe keeps its top gap at count=1',
        );
        assert.ok(
            !subscribeStyle.includes('margin-inline'),
            'single-issue subscribe is not centred off the shared edge',
        );
    });
});

describe('SCR-41 newsletter archive: Read issue link contrast, computed from tokens', () => {
    const tokenIn = (scope: string, name: string) => {
        const m = new RegExp(`${name.replace(/-/g, '\\-')}:\\s*(#[0-9a-fA-F]{6})`).exec(scope);
        assert.ok(m, `${name} must be a plain hex token in scope`);
        return m[1];
    };
    const luminance = (hex: string) => {
        const rgb = [0, 2, 4].map((i) => {
            const c = parseInt(hex.slice(i + 1, i + 3), 16) / 255;
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    };
    const contrast = (a: string, b: string) => {
        const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
    };

    const darkAt = tokens.search(/:root\[data-theme=["']?dark["']?\]/);
    assert.ok(darkAt > 0, 'dark token scope present');
    const lightScope = tokens.slice(0, darkAt);
    const darkScope = tokens.slice(darkAt, darkAt + 4000);

    it('light accent-600 on the card surface passes 4.5:1 (unchanged)', () => {
        const ratio = contrast(tokenIn(lightScope, '--color-accent-600'), tokenIn(lightScope, '--color-surface'));
        assert.ok(ratio >= 4.5, `light Read issue link contrast ${ratio.toFixed(2)}:1 must pass 4.5:1`);
    });

    it('dark twin accent-400 on the dark card surface passes 4.5:1, computed', () => {
        // The accent scale is defined once in :root (tokens.css:9-12) and shared
        // by both themes; only the surface is redefined in the dark scope.
        const twin = tokenIn(lightScope, '--color-accent-400');
        const surface = tokenIn(darkScope, '--color-surface');
        const ratio = contrast(twin, surface);
        assert.ok(ratio >= 4.5, `dark Read issue link contrast ${ratio.toFixed(2)}:1 must pass 4.5:1`);
        const old = contrast(tokenIn(lightScope, '--color-accent-600'), surface);
        assert.ok(old < 4.5, `negative control: accent-600 on the dark surface is ${old.toFixed(2)}:1 (the R3 defect)`);
    });

    it('wires the dark twin on the link itself, not a token fork', () => {
        assert.match(
            newsletterIndex,
            /\[data-theme=["']dark["']\][^{]*\.card-read-link\s*\{[^}]*color:\s*var\(--color-accent-400\)/,
            'dark theme lifts the Read issue link to the accent-400 twin',
        );
        assert.match(
            newsletterIndex,
            /\.card-read-link\s*\{[^}]*color:\s*var\(--color-accent-600/,
            'light link colour is unchanged',
        );
    });
});
