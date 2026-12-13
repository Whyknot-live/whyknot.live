/**
 * OG card layout and drawing for /tools/og-card.
 *
 * Canvas 2D on purpose. An SVG used as an image runs in secure static mode, so
 * an @font-face inside it never loads and the card renders in whatever face the
 * visitor's machine owns; a <foreignObject> taints the canvas on a blob: URL in
 * WebKit, so the export throws. `fillText` + `measureText` has neither problem
 * and needs no library, at the cost of wrapping text by hand — which is what
 * this file does.
 *
 * Layout is pure: the caller passes a measure function, so the wrapping and
 * shrink-to-fit maths is tested in plain node:test without a canvas. Only
 * `drawCard` touches a rendering context.
 *
 * Nothing here fetches anything. The card cannot read the visitor's site; the
 * copy on the page says so, and the code matches.
 */
export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;
export const CARD_PADDING = 72;
export const CARD_FILENAME = 'whyknot-og-card.png';

/** PNG signature: \x89 P N G \r \n \x1a \n. Checked on the produced bytes. */
export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/**
 * True when the bytes begin with the PNG signature. The download path asks this
 * before it hands a file to the visitor, so a browser that encodes something
 * else can never pass a .png off as a card.
 */
export function isPng(bytes: Uint8Array): boolean {
    if (bytes.length < PNG_SIGNATURE.length) return false;
    return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

/** Canvas text measurement: (text, font size in px, weight) → width in px. */
export type Measure = (text: string, fontPx: number, weight: number) => number;

export type CardThemeName = 'light' | 'dark';

export interface CardPalette {
    bg: string;
    text: string;
    muted: string;
    accent: string;
    /** Accent dark enough to read as text on this palette's background. */
    accentInk: string;
    blue: string;
}

/**
 * Token-matched pairs from tokens.css, the same way embed-badges.ts keeps its
 * own pair: a canvas drawing call cannot read a CSS variable, and the card theme
 * is chosen independently of the page theme, so :root[data-theme] cannot hand
 * us the other set. Keep these in step with tokens.css.
 */
export const CARD_PALETTES: Record<CardThemeName, CardPalette> = {
    light: {
        bg: '#ffffff',
        text: '#092a28',
        muted: '#486664',
        accent: '#20c5b5',
        // accent-500 rather than accent-400: the 28px site name needs 3:1 on white.
        accentInk: '#189386',
        blue: '#2a8fc9',
    },
    dark: {
        bg: '#163330',
        text: '#c5efe9',
        muted: '#7bd2c6',
        accent: '#2fddcc',
        accentInk: '#2fddcc',
        blue: '#4dafe6',
    },
};

export interface CardInput {
    siteName: string;
    title: string;
    subtitle: string;
}

export interface CardLayout {
    knot: { x: number; y: number; size: number };
    siteName: { text: string; size: number; x: number; top: number; maxWidth: number };
    title: { size: number; lineHeight: number; lines: string[]; x: number; top: number };
    subtitle: { size: number; lineHeight: number; lines: string[]; x: number; top: number } | null;
    rule: { x: number; y: number; width: number };
    footer: { text: string; size: number; x: number; top: number };
}

export interface FittedText {
    size: number;
    lineHeight: number;
    lines: string[];
    truncated: boolean;
}

/** Line box as a share of the font size. 1.06 keeps big display type tight. */
export function lineHeightFor(fontPx: number): number {
    return Math.round(fontPx * 1.06);
}

/** Break one word too wide for a line into character chunks that fit. */
function breakWord(word: string, maxWidth: number, measure: (line: string) => number): string[] {
    const pieces: string[] = [];
    let chunk = '';
    for (const char of word) {
        const next = chunk + char;
        if (chunk && measure(next) > maxWidth) {
            pieces.push(chunk);
            chunk = char;
        } else {
            chunk = next;
        }
    }
    if (chunk) pieces.push(chunk);
    return pieces;
}

/**
 * Greedy word wrap. `measure` is already bound to the font size in use.
 * A word wider than the line is hard-broken rather than allowed to overflow.
 */
export function wrapText(text: string, maxWidth: number, measure: (line: string) => number): string[] {
    const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    const lines: string[] = [];
    let current = '';

    const place = (word: string) => {
        if (!current) {
            if (measure(word) <= maxWidth) {
                current = word;
                return;
            }
            const pieces = breakWord(word, maxWidth, measure);
            lines.push(...pieces.slice(0, -1));
            current = pieces[pieces.length - 1] ?? '';
            return;
        }
        if (measure(`${current} ${word}`) <= maxWidth) {
            current = `${current} ${word}`;
            return;
        }
        lines.push(current);
        current = '';
        place(word);
    };

    for (const word of words) place(word);
    if (current) lines.push(current);
    return lines;
}

function withEllipsis(line: string, maxWidth: number, measure: (line: string) => number): string {
    let text = line;
    while (text.length > 0 && measure(`${text}…`) > maxWidth) text = text.slice(0, -1);
    return `${text.trimEnd()}…`;
}

export interface FitOptions {
    maxWidth: number;
    measure: (text: string, fontPx: number) => number;
    maxSize: number;
    minSize: number;
    step?: number;
    maxLines: number;
    maxHeight: number;
}

/**
 * Shrink from maxSize until the text fits maxLines and maxHeight. Past minSize
 * the text is cut at maxLines and finished with an ellipsis; it never overflows.
 */
export function fitLines(text: string, options: FitOptions): FittedText {
    const { maxWidth, measure, maxSize, minSize, step = 4, maxLines, maxHeight } = options;
    const trimmed = text.trim();
    if (!trimmed) return { size: maxSize, lineHeight: lineHeightFor(maxSize), lines: [], truncated: false };

    for (let size = maxSize; size >= minSize; size -= step) {
        const lineHeight = lineHeightFor(size);
        const lines = wrapText(trimmed, maxWidth, (line) => measure(line, size));
        // Height is checked against the lines this size actually needs, not the
        // line cap: a short title may use the full size, a long one may not.
        if (lines.length <= maxLines && lines.length * lineHeight <= maxHeight) {
            return { size, lineHeight, lines, truncated: false };
        }
    }

    const lineHeight = lineHeightFor(minSize);
    const lines = wrapText(trimmed, maxWidth, (line) => measure(line, minSize));
    const kept = lines.slice(0, maxLines);
    if (kept.length > 0 && lines.length > maxLines) {
        kept[kept.length - 1] = withEllipsis(kept[kept.length - 1], maxWidth, (line) => measure(line, minSize));
    }
    return { size: minSize, lineHeight, lines: kept, truncated: lines.length > maxLines };
}

const SITE_NAME_SIZE = 28;
const KNOT_SIZE = 40;
const TITLE_TOP = 168;
const TITLE_MAX_HEIGHT = 280;
const SUBTITLE_GAP = 24;
const RULE_Y = 512;
const FOOTER_TOP = 536;
const FOOTER_SIZE = 22;

export function layoutCard(input: CardInput, measure: Measure): CardLayout {
    const contentWidth = CARD_WIDTH - CARD_PADDING * 2;

    const title = fitLines(input.title, {
        maxWidth: contentWidth,
        measure: (text, size) => measure(text, size, 700),
        maxSize: 84,
        minSize: 42,
        maxLines: 3,
        maxHeight: TITLE_MAX_HEIGHT,
    });

    const subtitleTop = TITLE_TOP + title.lines.length * title.lineHeight + SUBTITLE_GAP;
    const subtitleRoom = RULE_Y - SUBTITLE_GAP - subtitleTop;
    const subtitleFit = fitLines(input.subtitle, {
        maxWidth: contentWidth,
        measure: (text, size) => measure(text, size, 400),
        maxSize: 30,
        minSize: 22,
        maxLines: 2,
        maxHeight: subtitleRoom,
    });
    // The cut-to-fit fallback can still be taller than the room left under a
    // three-line title. Dropping the subtitle beats drawing it over the rule.
    const subtitleKept =
        subtitleFit.lines.length > 0 && subtitleFit.lines.length * subtitleFit.lineHeight <= subtitleRoom;

    return {
        knot: { x: CARD_PADDING, y: 56, size: KNOT_SIZE },
        siteName: {
            text: input.siteName.trim(),
            size: SITE_NAME_SIZE,
            x: CARD_PADDING + KNOT_SIZE + 20,
            top: 84,
            maxWidth: contentWidth - KNOT_SIZE - 20,
        },
        title: { size: title.size, lineHeight: title.lineHeight, lines: title.lines, x: CARD_PADDING, top: TITLE_TOP },
        subtitle: subtitleKept
            ? {
                  size: subtitleFit.size,
                  lineHeight: subtitleFit.lineHeight,
                  lines: subtitleFit.lines,
                  x: CARD_PADDING,
                  top: subtitleTop,
              }
            : null,
        rule: { x: CARD_PADDING, y: RULE_Y, width: contentWidth },
        footer: { text: 'whyknot.live', size: FOOTER_SIZE, x: CARD_PADDING, top: FOOTER_TOP },
    };
}

/** The knot tick from Icon.astro, on the same 24-grid, drawn at any size. */
const KNOT_PATH = 'M7 17 C 4 13 5 7 10 6 C 15 5 19 8 18 12 C 17 15 13 16 11 14 C 10 12 11 10 13 10 C 16 10 18 12 19 15';

export function drawKnot(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string): void {
    const scale = size / 24;
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    const path = new Path2D(KNOT_PATH);
    ctx.stroke(path);
    ctx.restore();
}

export interface DrawOptions {
    fonts: { sans: string; mono: string };
}

/** Paint one card. Everything drawn is local text and local paths: no image, no network. */
export function drawCard(
    ctx: CanvasRenderingContext2D,
    layout: CardLayout,
    palette: CardPalette,
    options: DrawOptions,
): void {
    const { sans, mono } = options.fonts;
    ctx.save();
    ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    ctx.fillStyle = palette.bg;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    ctx.textBaseline = 'top';

    drawKnot(ctx, layout.knot.x, layout.knot.y, layout.knot.size, palette.accent);

    if (layout.siteName.text) {
        ctx.fillStyle = palette.accentInk;
        ctx.font = `600 ${layout.siteName.size}px ${sans}`;
        let name = layout.siteName.text;
        while (name.length > 1 && ctx.measureText(name).width > layout.siteName.maxWidth) name = name.slice(0, -1);
        ctx.fillText(name, layout.siteName.x, layout.siteName.top);
    }

    ctx.fillStyle = palette.text;
    ctx.font = `700 ${layout.title.size}px ${sans}`;
    layout.title.lines.forEach((line, index) => {
        ctx.fillText(line, layout.title.x, layout.title.top + index * layout.title.lineHeight);
    });

    if (layout.subtitle) {
        // Held in a local: the narrowing on `layout.subtitle` does not survive into the callback.
        const subtitle = layout.subtitle;
        ctx.fillStyle = palette.muted;
        ctx.font = `400 ${subtitle.size}px ${sans}`;
        subtitle.lines.forEach((line, index) => {
            ctx.fillText(line, subtitle.x, subtitle.top + index * subtitle.lineHeight);
        });
    }

    const gradient = ctx.createLinearGradient(layout.rule.x, 0, layout.rule.x + layout.rule.width, 0);
    gradient.addColorStop(0, palette.accent);
    gradient.addColorStop(1, palette.blue);
    ctx.fillStyle = gradient;
    ctx.fillRect(layout.rule.x, layout.rule.y, layout.rule.width, 2);

    ctx.fillStyle = palette.muted;
    ctx.font = `500 ${layout.footer.size}px ${mono}`;
    ctx.fillText(layout.footer.text, layout.footer.x, layout.footer.top);

    ctx.restore();
}
