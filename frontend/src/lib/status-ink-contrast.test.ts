import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const tokensCss = readFileSync(new URL('../styles/tokens.css', import.meta.url), 'utf8');
const toolsCss = readFileSync(new URL('../styles/components/tools.css', import.meta.url), 'utf8');

type Rgb = [number, number, number];

function hexToRgb(hex: string): Rgb {
    const clean = hex.replace('#', '');
    return [parseInt(clean.slice(0, 2), 16), parseInt(clean.slice(2, 4), 16), parseInt(clean.slice(4, 6), 16)];
}

function composite(fg: Rgb, alpha: number, bg: Rgb): Rgb {
    return [
        fg[0] * alpha + bg[0] * (1 - alpha),
        fg[1] * alpha + bg[1] * (1 - alpha),
        fg[2] * alpha + bg[2] * (1 - alpha),
    ];
}

function luminance([r, g, b]: Rgb): number {
    const lin = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(a: Rgb, b: Rgb): number {
    const l1 = luminance(a);
    const l2 = luminance(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractBlock(selector: string): string {
    const escaped = selector.replace(/[[\]]/g, '\\$&').replace(/=([a-zA-Z0-9_-]+)/g, '=["\']?$1["\']?');
    const re = new RegExp(`^${escaped}\\s*\\{([\\s\\S]*?)^\\}`, 'm');
    const match = re.exec(tokensCss);
    assert.ok(match, `expected block for ${selector} in tokens.css`);
    return match[1];
}

function readToken(block: string, name: string): string {
    const re = new RegExp(`${name.replace(/-/g, '\\-')}\\s*:\\s*([^;]+);`);
    const match = re.exec(block);
    assert.ok(match, `expected token ${name}`);
    return match[1].trim();
}

function resolveColor(value: string, surface: Rgb): Rgb {
    if (value.startsWith('#')) return hexToRgb(value);
    const mix = /color-mix\(\s*in srgb\s*,\s*(#[0-9a-fA-F]{6})\s+(\d+(?:\.\d+)?)%\s*,\s*transparent\s*\)/.exec(value);
    assert.ok(mix, `unsupported color expression: ${value}`);
    return composite(hexToRgb(mix[1]), Number(mix[2]) / 100, surface);
}

describe('status ink token contrast', () => {
    const lightBlock = extractBlock(':root');
    const darkBlock = extractBlock(':root[data-theme=dark]');

    for (const [theme, block] of [
        ['light', lightBlock],
        ['dark', darkBlock],
    ] as const) {
        const surface = hexToRgb(readToken(block, '--color-surface'));

        it(`clears 4.5:1 for all 7 ${theme}-theme inspector status pairings`, () => {
            const successInk = hexToRgb(readToken(block, '--color-success-ink'));
            const warningInk = hexToRgb(readToken(block, '--color-warning-ink'));
            const dangerInk = hexToRgb(readToken(block, '--color-danger-ink'));

            const successBg = resolveColor(readToken(block, '--color-success-bg'), surface);
            const warningBg = resolveColor(readToken(block, '--color-warning-bg'), surface);
            const dangerBg = resolveColor(readToken(block, '--color-danger-bg'), surface);

            const pairings: Array<[string, Rgb, Rgb]> = [
                ['.tool-status[data-state="error"]', dangerInk, surface],
                ['.tool-count[data-state="pass"]', successInk, surface],
                ['.tool-count[data-state="warn"]', warningInk, surface],
                ['.tool-count[data-state="fail"]', dangerInk, surface],
                ['.tool-state[data-state="pass"]', successInk, successBg],
                ['.tool-state[data-state="warn"]', warningInk, warningBg],
                ['.tool-state[data-state="fail"]', dangerInk, dangerBg],
            ];

            for (const [label, fg, bg] of pairings) {
                const ratio = contrastRatio(fg, bg);
                assert.ok(ratio >= 4.5, `${theme} ${label} contrast ${ratio.toFixed(2)}:1 is below 4.5:1`);
            }
        });
    }

    it('uses status ink tokens for inspector text while keeping base accents for borders', () => {
        assert.match(toolsCss, /\.tool-status\[data-state=['"]error['"]\]\s*\{[^}]*var\(--color-danger-ink\)/);
        assert.match(toolsCss, /\.tool-count\[data-state=['"]pass['"]\]\s*\{[^}]*var\(--color-success-ink\)/);
        assert.match(toolsCss, /\.tool-count\[data-state=['"]warn['"]\]\s*\{[^}]*var\(--color-warning-ink\)/);
        assert.match(toolsCss, /\.tool-count\[data-state=['"]fail['"]\]\s*\{[^}]*var\(--color-danger-ink\)/);
        assert.match(toolsCss, /\.tool-state\[data-state=['"]pass['"]\]\s*\{[^}]*color:\s*var\(--color-success-ink\)/);
        assert.match(toolsCss, /\.tool-state\[data-state=['"]warn['"]\]\s*\{[^}]*color:\s*var\(--color-warning-ink\)/);
        assert.match(toolsCss, /\.tool-state\[data-state=['"]fail['"]\]\s*\{[^}]*color:\s*var\(--color-danger-ink\)/);
        assert.match(
            toolsCss,
            /\.tool-check\[data-state=['"]pass['"]\]\s*\{[^}]*border-left-color:\s*var\(--color-success\)/,
        );
    });
});
