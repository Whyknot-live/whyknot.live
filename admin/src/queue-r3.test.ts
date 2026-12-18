/**
 * AUDIT-1213 step-6 final re-score, fix round 3 cluster C (SCR-68 only,
 * 13 Dec 2026; rescore2-partB.md SCR-68, 5/10 still <6):
 * - MAJOR truncation-by-design: site names ellipsised on one line and every
 *   tagline ended at the 2-line clamp (queue-r2 SCR-68b pinned that clamp;
 *   this round deliberately reverses it — the editor queue must show the
 *   deciding text whole, rows grow). queue-r2.test.ts 68b/68e carry matching
 *   deliberate updates.
 * - MAJOR default scope: the queue opened on All while the stat card counted
 *   Queued. Default must be the queued scope the stat counts (backend:
 *   routes/admin.ts exact-status filter + queued count; submit inserts
 *   status 'queued'), the same mechanism claims landed in R2 (awaiting) and
 *   reviews shows (pending).
 * - Minors: three stacked 44px action buttons per row with disabled states
 *   washed to near-invisible ghosts; a topic chip wrapping inside its pill; a
 *   long host wrapping after its dot mid-domain; Slot date and Created
 *   running together. Count+Refresh grouping (R2-68) is retained and pinned.
 * Source guards, house pattern (queue-r2/queue-rows style).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const submissionsPage = readFileSync(new URL('./pages/submissions.astro', import.meta.url), 'utf8');
const submissionsCss = readFileSync(new URL('./styles/submissions.css', import.meta.url), 'utf8');

/** Body of the first rule whose selector text matches `selector`. */
function ruleBody(source: string, selector: RegExp): string {
    const match = source.match(new RegExp(`${selector.source}[^{]*\\{([^}]*)\\}`));
    return match?.[1] ?? '';
}

// ---- R3-68a: site name wraps whole, no ellipsis / one-line clamp ----
describe('R3-68: site name wraps whole (no ellipsis), tagline shows full', () => {
    const nameBody = ruleBody(submissionsCss, /\.sub-site-name/);
    const tagBody = ruleBody(submissionsCss, /\.sub-tagline/);

    it('pins name free of nowrap/ellipsis/line-clamp, wrapping by break-word', () => {
        assert.doesNotMatch(nameBody, /white-space:\s*nowrap/, 'name must not be forced to one line');
        assert.doesNotMatch(nameBody, /text-overflow:\s*ellipsis/, 'ellipsis hiding deciding text is the defect');
        assert.doesNotMatch(nameBody, /-webkit-line-clamp/, 'a clamp (even 2-line) hides the tail behind …');
        assert.match(nameBody, /overflow-wrap:\s*(break-word|anywhere)/, 'long names wrap inside the cell');
    });

    it('pins tagline free of the 2-line clamp, wrapping by break-word', () => {
        assert.doesNotMatch(tagBody, /-webkit-line-clamp/, 'pre-fix 2-line clamp must not pass');
        assert.doesNotMatch(tagBody, /text-overflow:\s*ellipsis/);
        assert.doesNotMatch(tagBody, /display:\s*-webkit-box/);
        assert.match(tagBody, /overflow-wrap:\s*(break-word|anywhere)/, 'row grows to show the full tagline');
    });

    it('keeps title attributes as a supplement only (full text already visible)', () => {
        assert.match(submissionsPage, /nameStrong\.title = sub\.name \|\| sub\.slug/);
        assert.match(submissionsPage, /tagline\.title = sub\.tagline/);
        assert.match(submissionsPage, /nameStrong\.className = 'sub-site-name'/);
        assert.match(submissionsPage, /tagline\.className = 'cell-sub sub-tagline'/);
    });

    it('negative control: the R2 clamp rules fail both checks', () => {
        const nameFixture =
            '.sub-site-name { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }';
        const tagFixture = '.cell-sub.sub-tagline { display: -webkit-box; -webkit-line-clamp: 2; overflow: hidden; }';
        assert.doesNotMatch(ruleBody(nameFixture, /\.sub-site-name/), /overflow-wrap/, 'R2 name rule must not pass');
        assert.match(
            ruleBody(tagFixture, /\.sub-tagline/),
            /-webkit-line-clamp/,
            'fixture sanity: clamp present in fixture',
        );
        assert.strictEqual(
            /display:\s*-webkit-box/.test(ruleBody(tagFixture, /\.sub-tagline/)),
            true,
            'R2 tagline rule must not pass',
        );
    });
});

// ---- R3-68b: default scope is queued, the scope the Queued stat counts ----
describe('R3-68: queue opens on the queued scope the stat counts', () => {
    const coherent = (source: string) =>
        /let currentStatus = 'queued'/.test(source) &&
        /data-status="queued" aria-pressed="true"/.test(source) &&
        /data-status="" aria-pressed="false"/.test(source) &&
        /countByStatus\('queued'\)/.test(source) &&
        /<div class="stat-label">Queued<\/div>/.test(source) &&
        /if \(currentStatus\) params\.set\('status', currentStatus\)/.test(source);

    it('pins default queued filter + pressed Queued chip + Queued stat on the same scope', () => {
        assert.strictEqual(
            coherent(submissionsPage),
            true,
            'stat Queued count == default-view total by construction (status=queued)',
        );
    });

    it('negative control: the pre-fix All-default page fails coherence', () => {
        const fixture = submissionsPage
            .replace("let currentStatus = 'queued'", "let currentStatus = ''")
            .replace('data-status="queued" aria-pressed="true"', 'data-status="queued" aria-pressed="false"')
            .replace('data-status="" aria-pressed="false"', 'data-status="" aria-pressed="true"');
        assert.strictEqual(
            coherent(fixture),
            false,
            'All-default must not pass (table leads history, stat counts queued)',
        );
    });
});

// ---- R3-68c: compact inline actions, disabled visible not ghost ----
describe('R3-68: actions are a compact 2-row inline grid; disabled stays readable', () => {
    const group = ruleBody(submissionsCss, /\.action-group/);
    const disabled = ruleBody(submissionsCss, /\.action-btn:disabled/);

    it('pins a two-column grid (Approve|Reject, Request changes spanning below)', () => {
        assert.match(group, /display:\s*grid/);
        assert.match(
            group,
            /grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/,
            'compact inline pair, not the 3-high stack',
        );
        assert.match(
            ruleBody(submissionsCss, /\.action-btn--changes(?![\w:-])/),
            /grid-column:\s*1\s*\/\s*-1/,
            'Request changes spans the second row',
        );
        assert.match(ruleBody(submissionsCss, /\.sub-actions-cell/), /min-width:/, 'actions column has a floor width');
    });

    it('pins DOM order matching the visual order (Approve, Reject, Request changes)', () => {
        const approve = submissionsPage.indexOf("makeActionButton('Approve'");
        const reject = submissionsPage.indexOf("makeActionButton('Reject'");
        const changes = submissionsPage.indexOf("makeActionButton('Request changes'");
        assert.ok(approve >= 0 && reject > approve && changes > reject, 'tab order follows the grid rows');
    });

    it('pins disabled buttons on the alt surface with muted text at full opacity', () => {
        assert.match(
            disabled,
            /background:\s*var\(--color-surface-alt\)/,
            'disabled reads on a solid token surface, not a wash',
        );
        assert.match(disabled, /color:\s*var\(--color-text-muted\)/, 'disabled label stays a dark token colour');
        assert.doesNotMatch(disabled, /opacity:\s*0\.[0-6]/, 'no ghost wash (pre-fix was opacity 0.5)');
    });

    it('negative controls: the R2 stack and the ghost disabled rule both fail', () => {
        const stackFixture = '.action-group { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.5rem; }';
        assert.doesNotMatch(ruleBody(stackFixture, /\.action-group/), /repeat\(2/, 'single-column stack must not pass');
        const ghostFixture = '.action-btn:disabled { opacity: 0.5; cursor: not-allowed; }';
        assert.match(
            ruleBody(ghostFixture, /\.action-btn:disabled/),
            /opacity:\s*0\.[0-6]/,
            'fixture sanity: ghost opacity present',
        );
    });
});

// ---- R3-68d: topic chips single-line pills ----
describe('R3-68: topic chips never wrap inside the pill', () => {
    it('pins nowrap on topic badges and a floor width on the topics cell', () => {
        const badge = submissionsCss.match(/\.sub-topics-cell \.interest-badge\s*\{([^}]*)\}/);
        assert.ok(badge, 'topics badge rule exists');
        assert.match(badge![1], /white-space:\s*nowrap/, 'multi-word topic stays on one line inside its pill');
        assert.match(
            ruleBody(submissionsCss, /\.sub-topics-cell/),
            /min-width:/,
            'topics column floored for the longest chip',
        );
    });

    it('negative control: a wrapping badge rule fails', () => {
        assert.doesNotMatch(
            ruleBody('.interest-badge { display: inline-block; }', /\.sub-topics-cell \.interest-badge/),
            /white-space:\s*nowrap/,
        );
    });
});

// ---- R3-68e: URL host on one line; dot-break nodes retained as backstop ----
describe('R3-68: long hosts paint on one line (dots are the only break points)', () => {
    it('pins .sub-url nowrap + normal overflow-wrap and a widened URL column', () => {
        const body = ruleBody(submissionsCss, /\.sub-url(?![\w-])/);
        assert.match(body, /white-space:\s*nowrap/, 'host never wraps mid-domain on screen');
        assert.match(body, /overflow-wrap:\s*normal/);
        assert.doesNotMatch(body, /anywhere/, 'mid-label anywhere breaks stay banned');
        assert.match(
            ruleBody(submissionsCss, /\.sub-url-cell/),
            /min-width:\s*(11|11\.5|12)rem/,
            'URL column widened so long hosts fit whole',
        );
    });

    it('retains the wbr-after-dot rendering (backstop if a host outgrows the column)', () => {
        assert.match(submissionsPage, /createElement\('wbr'\)/);
        assert.match(submissionsPage, /\.split\('\.'\)/);
        assert.match(submissionsPage, /createTextNode\('\.'\)/);
    });

    it('negative control: the pre-fix wrapping URL rule fails the nowrap pin', () => {
        assert.doesNotMatch(
            ruleBody('.sub-url { overflow-wrap: anywhere; }', /\.sub-url(?![\w-])/),
            /white-space:\s*nowrap/,
        );
    });
});

// ---- R3-68f: Slot date and Created separated by real padding ----
describe('R3-68: date columns carry separating inline padding', () => {
    it('pins .75rem inline padding on date cells (vs the .375rem table rhythm)', () => {
        const body = ruleBody(submissionsCss, /\.sub-date-cell/);
        assert.match(
            body,
            /padding-inline:\s*0\.75rem|padding-(left|right):\s*0\.75rem/,
            'slot/created gap is double the cell rhythm',
        );
        assert.match(body, /white-space:\s*nowrap/);
        assert.match(body, /font-variant-numeric:\s*tabular-nums/);
    });

    it('negative control: the R2 date rule (rhythm padding only) fails', () => {
        const fixture = '.sub-date-cell { white-space: nowrap; font-variant-numeric: tabular-nums; }';
        assert.doesNotMatch(
            ruleBody(fixture, /\.sub-date-cell/),
            /padding-inline:\s*0\.75rem|padding-(left|right):\s*0\.75rem/,
            'run-together dates must not pass',
        );
    });
});

// ---- R3-68g: count+Refresh grouping retained through the default change ----
describe('R3-68: result count stays grouped with Refresh', () => {
    it('pins the pill group (R2-68 retained) holding count then Refresh', () => {
        const m = submissionsPage.match(/<div class="control-actions queue-result-group">[\s\S]*?<\/div>/);
        assert.ok(m, 'grouped wrapper retained');
        assert.ok(
            m![0].indexOf('id="resultCount"') < m![0].indexOf('id="refreshBtn"'),
            'count precedes Refresh inside the group',
        );
        assert.match(
            ruleBody(submissionsCss, /\.queue-result-group(?![\w-])/),
            /border:\s*1px solid var\(--color-border\)/,
        );
    });
});
