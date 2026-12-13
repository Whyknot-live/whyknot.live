import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
    CARD_HEIGHT,
    CARD_PADDING,
    CARD_WIDTH,
    fitLines,
    isPng,
    layoutCard,
    lineHeightFor,
    wrapText,
    type Measure,
} from './og-card';

/** Deterministic stand-in for ctx.measureText: 0.55em per character. */
const measure: Measure = (text, fontPx, weight) => text.length * fontPx * (weight >= 700 ? 0.56 : 0.52);

const bound =
    (fontPx: number, weight = 400) =>
    (line: string) =>
        measure(line, fontPx, weight);

describe('wrapText', () => {
    it('breaks between words and never exceeds the line width', () => {
        const lines = wrapText('A headline that fits on a card', 300, bound(40));
        assert.ok(lines.length > 1);
        for (const line of lines) {
            assert.ok(measure(line, 40, 400) <= 300, `line over the limit: ${line}`);
            assert.strictEqual(line, line.trim());
        }
        assert.strictEqual(lines.join(' '), 'A headline that fits on a card');
    });

    it('keeps a short line whole', () => {
        assert.deepStrictEqual(wrapText('Short', 1000, bound(30)), ['Short']);
    });

    it('hard-breaks a single word wider than the line instead of overflowing', () => {
        const lines = wrapText('supercalifragilisticexpialidocious', 120, bound(40));
        assert.ok(lines.length > 1);
        for (const line of lines) assert.ok(measure(line, 40, 400) <= 120, `line over the limit: ${line}`);
    });

    it('collapses whitespace and returns nothing for blank text', () => {
        assert.deepStrictEqual(wrapText('   ', 400, bound(30)), []);
        assert.deepStrictEqual(wrapText('a   b', 400, bound(30)), ['a b']);
    });
});

describe('fitLines', () => {
    const options = {
        maxWidth: 600,
        measure: (text: string, size: number) => measure(text, size, 700),
        maxSize: 84,
        minSize: 42,
        maxLines: 3,
        maxHeight: 280,
    };

    it('picks a size whose lines fit both the line count and the box height', () => {
        const fitted = fitLines('Ship a launch page that reads well', options);
        assert.ok(fitted.size <= 84);
        assert.ok(fitted.lines.length <= 3);
        assert.ok(fitted.lines.length * fitted.lineHeight <= options.maxHeight);
        assert.strictEqual(fitted.truncated, false);
    });

    it('uses the full size when the text wraps to one line', () => {
        const fitted = fitLines('Ship it', options);
        assert.strictEqual(fitted.size, 84);
        assert.deepStrictEqual(fitted.lines, ['Ship it']);
    });

    it('never adds a fourth line: it shrinks, then cuts with an ellipsis', () => {
        const long = 'A title that keeps going and going until the card has to give up some of its size';
        const fitted = fitLines(long, options);
        assert.ok(fitted.size < 84, 'a long title must shrink');
        assert.ok(fitted.lines.length <= 3);
        assert.ok(fitted.size >= 42);
    });

    it('cuts at the line limit with an ellipsis rather than overflowing', () => {
        const tooLong = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ');
        const fitted = fitLines(tooLong, options);
        assert.strictEqual(fitted.lines.length, 3);
        assert.strictEqual(fitted.truncated, true);
        assert.ok(fitted.lines[2].endsWith('…'));
        for (const line of fitted.lines) assert.ok(measure(line, fitted.size, 700) <= 600);
    });

    it('returns no lines for empty text', () => {
        assert.deepStrictEqual(fitLines('   ', options).lines, []);
    });
});

describe('layoutCard', () => {
    const layout = layoutCard(
        { siteName: 'yoursite.com', title: 'A title that fits', subtitle: 'One line of context' },
        measure,
    );

    it('keeps every block inside the 1200 by 630 canvas', () => {
        assert.strictEqual(CARD_WIDTH, 1200);
        assert.strictEqual(CARD_HEIGHT, 630);
        for (const line of layout.title.lines) {
            assert.ok(measure(line, layout.title.size, 700) <= CARD_WIDTH - CARD_PADDING * 2);
        }
        const titleBottom = layout.title.top + layout.title.lines.length * layout.title.lineHeight;
        assert.ok(titleBottom < layout.rule.y);
        assert.ok(layout.subtitle !== null);
        if (layout.subtitle) {
            const subtitleBottom = layout.subtitle.top + layout.subtitle.lines.length * layout.subtitle.lineHeight;
            assert.ok(subtitleBottom <= layout.rule.y, 'subtitle must clear the rule');
            for (const line of layout.subtitle.lines) {
                assert.ok(measure(line, layout.subtitle.size, 400) <= CARD_WIDTH - CARD_PADDING * 2);
            }
        }
        assert.ok(layout.footer.top + lineHeightFor(layout.footer.size) <= CARD_HEIGHT);
    });

    it('drops the subtitle block when there is no subtitle', () => {
        const bare = layoutCard({ siteName: '', title: 'Only a title', subtitle: '' }, measure);
        assert.strictEqual(bare.subtitle, null);
        assert.strictEqual(bare.siteName.text, '');
    });

    it('drops a subtitle that would be drawn over the rule under a three-line title', () => {
        // Nine four-letter words: at 84px the 1056px content width holds four
        // words a line, so this is exactly three lines (267px of 280px) and the
        // block below it is left with 29px — less than one 22px subtitle line.
        const tall = layoutCard(
            {
                siteName: '',
                title: 'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii',
                subtitle: Array.from({ length: 24 }, () => 'word').join(' '),
            },
            measure,
        );
        assert.strictEqual(tall.title.lines.length, 3);
        assert.strictEqual(tall.subtitle, null);
        assert.ok(tall.title.top + tall.title.lines.length * tall.title.lineHeight < tall.rule.y);
    });
});

describe('isPng', () => {
    // A real 1×1 PNG, not a signature-shaped stub: the export path hands the
    // visitor produced bytes, so the test starts from produced bytes.
    const ONE_PIXEL_PNG = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
    );

    it('accepts a real PNG and reads its bytes, not just a button', () => {
        const bytes = new Uint8Array(ONE_PIXEL_PNG);
        assert.strictEqual(bytes.length, 70);
        assert.strictEqual(isPng(bytes), true);
    });

    it('rejects a JPEG, an empty buffer and a cut-off signature', () => {
        assert.strictEqual(isPng(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, 0x00, 0x00])), false);
        assert.strictEqual(isPng(new Uint8Array()), false);
        assert.strictEqual(isPng(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), false);
        assert.strictEqual(isPng(ONE_PIXEL_PNG.slice(0, 40)), true);
        assert.strictEqual(isPng(Buffer.concat([ONE_PIXEL_PNG.slice(0, 4), Buffer.from([0x00])])), false);
    });
});
