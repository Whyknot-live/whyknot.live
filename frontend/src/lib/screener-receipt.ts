/**
 * Screener receipt card for /screener/report/[id] (T-080, 11 Dec 2026).
 *
 * A screenshot-ready 1200×630 card drawn on a canvas in the visitor's own tab,
 * from the scan payload alone: the domain, the scan date, the overall and pillar
 * scores the scan measured, the security-header outcomes it checked, the checks
 * it returned (pass entries included), and the report link. Nothing is fetched, invented, graded or
 * converted — a number on this card is a number the scan produced, or it is not
 * drawn. The layout maths is pure (the caller passes a measure function), so the
 * fields and fit are tested in node:test without a canvas, the same split as
 * lib/og-card.ts, whose palettes, wrapping and PNG check this reuses.
 *
 * A persisted report link does not expire: the backend persists each completed
 * audit per scanId with no TTL (backend/src/utils/screener-reports.ts), so the URL
 * printed on the card keeps resolving to this same scan. When a scan could not
 * be persisted the API says so and the page replaces the non-expiring copy with
 * an honest may-vanish line (M1).
 */

import {
    CARD_HEIGHT,
    CARD_PADDING,
    CARD_WIDTH,
    drawKnot,
    fitLines,
    lineHeightFor,
    wrapText,
    type CardPalette,
    type Measure,
} from './og-card';

/** The slice of a scan audit the receipt reads. Structural, so the page's Audit fits. */
export interface ReceiptAuditLike {
    scanId: string;
    domain: string;
    url: string;
    timestamp: string;
    scores: { overall: number; performance: number; accessibility: number; bestPractices: number; seo: number };
    security: { headers: Array<{ status: 'pass' | 'warning' | 'fail' }> };
    findings: Array<{ severity: string }>;
}

export interface ReceiptPillar {
    label: string;
    value: number;
}

export interface ReceiptInput {
    domain: string;
    /** '3 Dec 2026' in UTC, or '' when the scan timestamp cannot be read. */
    dateLabel: string;
    reportUrl: string;
    overall: number;
    pillars: ReceiptPillar[];
    headerCounts: { pass: number; warning: number; fail: number };
    findingsCount: number;
    summaryLines: string[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

/** UTC day-month-year, so the card date is the scan's date in every timezone. */
export function formatScanDate(timestamp: string): string {
    const parsed = new Date(timestamp);
    if (Number.isNaN(parsed.valueOf())) return '';
    return `${parsed.getUTCDate()} ${MONTHS[parsed.getUTCMonth()]} ${parsed.getUTCFullYear()}`;
}

/**
 * Scores are integers 0-100 in the screener; clamp a stray value instead of trusting it.
 * Exported so the report page prints and rings the overall with the exact same
 * clamp the card draws with (m3) — one rule, no card/page divergence.
 */
export function clampScore(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.min(100, Math.max(0, Math.round(value)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
}

function isFiniteScore(value: unknown): boolean {
    return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Whether a parsed audit value has the shape the report page renders from:
 * the usable-audit fields the backend store checks (finite overall + pillars,
 * metrics, security headers array, findings and tech stack arrays) under the
 * asked scanId. The sessionStorage path validates with this before casting or
 * drawing (m4), so a wrong-shape cached audit renders the empty state and can
 * never throw inside the card builder.
 */
export function isRenderableAudit(value: unknown, scanId: string): boolean {
    if (!isRecord(value)) return false;
    if (value.scanId !== scanId) return false;
    if (typeof value.domain !== 'string' || typeof value.url !== 'string') return false;
    if (typeof value.timestamp !== 'string') return false;
    if (!isRecord(value.scores)) return false;
    const scores = value.scores;
    if (
        !isFiniteScore(scores.overall) ||
        !isFiniteScore(scores.performance) ||
        !isFiniteScore(scores.accessibility) ||
        !isFiniteScore(scores.bestPractices) ||
        !isFiniteScore(scores.seo)
    ) {
        return false;
    }
    if (!isRecord(value.metrics)) return false;
    if (!isRecord(value.security) || !Array.isArray(value.security.headers)) return false;
    if (!value.security.headers.every((header) => isRecord(header))) return false;
    if (!Array.isArray(value.findings) || !value.findings.every((finding) => isRecord(finding))) return false;
    if (!Array.isArray(value.techStack) || !value.techStack.every((item) => isRecord(item))) return false;
    return true;
}

/** Every field on the card, taken from the scan payload and nowhere else. */
export function buildReceiptInput(audit: ReceiptAuditLike, reportUrl: string): ReceiptInput {
    const headerCounts = { pass: 0, warning: 0, fail: 0 };
    for (const header of audit.security.headers) {
        if (header.status === 'pass') headerCounts.pass += 1;
        else if (header.status === 'warning') headerCounts.warning += 1;
        // Fail-closed (m2): the scanner emits only pass|warning|fail, so any
        // other status is an outcome the card cannot credit — count it as fail
        // instead of silently dropping it, keeping pass+warning+fail == total.
        else headerCounts.fail += 1;
    }
    // Faithful to the returned payload: pass findings are checks the scan ran,
    // and the page list below the card shows them too. The summary line labels
    // the count "Checks returned" so it cannot be read as an issue count (m2).
    const findingsCount = audit.findings.length;
    return {
        domain: audit.domain.trim(),
        dateLabel: formatScanDate(audit.timestamp),
        reportUrl: reportUrl.trim(),
        overall: clampScore(audit.scores.overall),
        pillars: [
            { label: 'Performance', value: clampScore(audit.scores.performance) },
            { label: 'Accessibility', value: clampScore(audit.scores.accessibility) },
            { label: 'Best Practices', value: clampScore(audit.scores.bestPractices) },
            { label: 'SEO', value: clampScore(audit.scores.seo) },
        ],
        headerCounts,
        findingsCount,
        summaryLines: [
            `Security headers: ${headerCounts.pass} pass · ${headerCounts.warning} warning · ${headerCounts.fail} fail`,
            `Checks returned: ${findingsCount}`,
        ],
    };
}

/** The download name: the scanned domain, lowercased, with anything path-like cut. */
export function receiptFilename(domain: string): string {
    const clean = domain
        .trim()
        .toLowerCase()
        .split('/')[0]
        .replace(/[^a-z0-9.-]/g, '');
    return `whyknot-receipt-${clean || 'site'}.png`;
}

export interface ReceiptPillarRow {
    label: string;
    value: number;
    x: number;
    y: number;
    height: number;
    trackX: number;
    trackWidth: number;
    fillWidth: number;
    valueX: number;
}

export interface ReceiptLayout {
    knot: { x: number; y: number; size: number };
    eyebrow: { text: string; size: number; x: number; top: number };
    domain: { size: number; lineHeight: number; lines: string[]; x: number; top: number };
    dateLine: { text: string; size: number; x: number; top: number } | null;
    overall: { value: string; size: number; x: number; top: number; label: string; labelSize: number };
    pillars: ReceiptPillarRow[];
    summary: { size: number; lineHeight: number; lines: string[]; x: number; top: number };
    rule: { x: number; y: number; width: number };
    footer: { size: number; lineHeight: number; lines: string[]; x: number; top: number };
}

const EYEBROW_TOP = 62;
const DOMAIN_TOP = 118;
const DATE_GAP = 16;
const OVERALL_SIZE = 118;
const PILLAR_LABEL_WIDTH = 330;
const PILLAR_TRACK_WIDTH = 540;
const PILLAR_ROW_HEIGHT = 46;
const PILLAR_TEXT_SIZE = 26;
const SUMMARY_SIZE = 26;
const SUMMARY_LINE_HEIGHT = 38;
const RULE_Y = 548;
const FOOTER_TOP = 568;
const FOOTER_SIZE = 24;

export function layoutReceiptCard(input: ReceiptInput, measure: Measure): ReceiptLayout {
    const contentWidth = CARD_WIDTH - CARD_PADDING * 2;

    // The overall number owns the right column beside the domain, so the domain
    // fit width stops clear of it instead of running underneath the score.
    const overallWidth = measure(String(input.overall), OVERALL_SIZE, 700);
    const domainMaxWidth = Math.max(280, contentWidth - overallWidth - 48);

    const domain = fitLines(input.domain, {
        maxWidth: domainMaxWidth,
        measure: (text, size) => measure(text, size, 700),
        maxSize: 76,
        minSize: 34,
        maxLines: 2,
        maxHeight: 200,
    });

    const dateTop = DOMAIN_TOP + domain.lines.length * domain.lineHeight + DATE_GAP;
    const dateLine = input.dateLabel
        ? { text: `Scanned ${input.dateLabel}`, size: 26, x: CARD_PADDING, top: dateTop }
        : null;

    const pillarTop = dateTop + (dateLine ? 64 : 28);
    const pillars: ReceiptPillarRow[] = input.pillars.map((pillar, index) => {
        const y = pillarTop + index * PILLAR_ROW_HEIGHT;
        return {
            label: pillar.label,
            value: pillar.value,
            x: CARD_PADDING,
            y,
            height: PILLAR_TEXT_SIZE,
            trackX: CARD_PADDING + PILLAR_LABEL_WIDTH,
            trackWidth: PILLAR_TRACK_WIDTH,
            fillWidth: (pillar.value / 100) * PILLAR_TRACK_WIDTH,
            valueX: CARD_PADDING + PILLAR_LABEL_WIDTH + PILLAR_TRACK_WIDTH + 20,
        };
    });

    const summaryTop = pillarTop + pillars.length * PILLAR_ROW_HEIGHT + 18;
    const summaryLines = input.summaryLines.flatMap((line) =>
        wrapText(line, contentWidth, (text) => measure(text, SUMMARY_SIZE, 400)),
    );

    const footerLines = wrapText(input.reportUrl, contentWidth, (text) => measure(text, FOOTER_SIZE, 400));

    return {
        knot: { x: CARD_PADDING, y: 50, size: 38 },
        eyebrow: { text: 'WHYKNOT SCREENER RECEIPT', size: 24, x: CARD_PADDING + 58, top: EYEBROW_TOP },
        domain: {
            size: domain.size,
            lineHeight: domain.lineHeight,
            lines: domain.lines,
            x: CARD_PADDING,
            top: DOMAIN_TOP,
        },
        dateLine,
        overall: {
            value: String(input.overall),
            size: OVERALL_SIZE,
            x: CARD_WIDTH - CARD_PADDING,
            top: DOMAIN_TOP - 8,
            label: 'Overall',
            labelSize: 24,
        },
        pillars,
        summary: {
            size: SUMMARY_SIZE,
            lineHeight: SUMMARY_LINE_HEIGHT,
            lines: summaryLines,
            x: CARD_PADDING,
            top: summaryTop,
        },
        rule: { x: CARD_PADDING, y: RULE_Y, width: contentWidth },
        footer: {
            size: FOOTER_SIZE,
            lineHeight: lineHeightFor(FOOTER_SIZE),
            lines: footerLines,
            x: CARD_PADDING,
            top: FOOTER_TOP,
        },
    };
}

export interface ReceiptDrawOptions {
    fonts: { sans: string; mono: string };
}

/** Paint one receipt. Everything drawn is scan data and local paths: no image, no network. */
export function drawReceiptCard(
    ctx: CanvasRenderingContext2D,
    layout: ReceiptLayout,
    palette: CardPalette,
    options: ReceiptDrawOptions,
): void {
    const { sans, mono } = options.fonts;
    ctx.save();
    ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    ctx.textBaseline = 'top';

    drawKnot(ctx, layout.knot.x, layout.knot.y, layout.knot.size, palette.accent);

    ctx.fillStyle = palette.accentInk;
    ctx.font = `600 ${layout.eyebrow.size}px ${sans}`;
    ctx.fillText(layout.eyebrow.text, layout.eyebrow.x, layout.eyebrow.top);

    // Overall sits right-aligned beside the domain; the domain fit already
    // reserved the left, and the number is drawn from its right edge.
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.text;
    ctx.font = `700 ${layout.overall.size}px ${sans}`;
    ctx.fillText(layout.overall.value, layout.overall.x, layout.overall.top);
    ctx.fillStyle = palette.muted;
    ctx.font = `500 ${layout.overall.labelSize}px ${sans}`;
    ctx.fillText(layout.overall.label, layout.overall.x, layout.overall.top + layout.overall.size + 6);
    ctx.textAlign = 'left';

    ctx.fillStyle = palette.text;
    ctx.font = `700 ${layout.domain.size}px ${sans}`;
    layout.domain.lines.forEach((line, index) => {
        ctx.fillText(line, layout.domain.x, layout.domain.top + index * layout.domain.lineHeight);
    });

    if (layout.dateLine) {
        ctx.fillStyle = palette.muted;
        ctx.font = `400 ${layout.dateLine.size}px ${sans}`;
        ctx.fillText(layout.dateLine.text, layout.dateLine.x, layout.dateLine.top);
    }

    for (const row of layout.pillars) {
        ctx.fillStyle = palette.text;
        ctx.font = `400 ${PILLAR_TEXT_SIZE}px ${sans}`;
        ctx.fillText(row.label, row.x, row.y);
        ctx.fillStyle = palette.accent;
        ctx.globalAlpha = 0.25;
        ctx.fillRect(row.trackX, row.y + 8, row.trackWidth, 10);
        ctx.globalAlpha = 1;
        ctx.fillRect(row.trackX, row.y + 8, row.fillWidth, 10);
        ctx.fillStyle = palette.text;
        ctx.font = `500 ${PILLAR_TEXT_SIZE}px ${mono}`;
        ctx.fillText(String(row.value), row.valueX, row.y);
    }

    ctx.fillStyle = palette.muted;
    ctx.font = `400 ${layout.summary.size}px ${sans}`;
    layout.summary.lines.forEach((line, index) => {
        ctx.fillText(line, layout.summary.x, layout.summary.top + index * layout.summary.lineHeight);
    });

    const gradient = ctx.createLinearGradient(layout.rule.x, 0, layout.rule.x + layout.rule.width, 0);
    gradient.addColorStop(0, palette.accent);
    gradient.addColorStop(1, palette.blue);
    ctx.fillStyle = gradient;
    ctx.fillRect(layout.rule.x, layout.rule.y, layout.rule.width, 2);

    ctx.fillStyle = palette.muted;
    ctx.font = `400 ${layout.footer.size}px ${mono}`;
    layout.footer.lines.forEach((line, index) => {
        ctx.fillText(line, layout.footer.x, layout.footer.top + index * layout.footer.lineHeight);
    });

    ctx.restore();
}
