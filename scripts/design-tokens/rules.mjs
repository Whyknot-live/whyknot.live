// Zero-dependency design-token rule engine shared by frontend/ and admin/.
// Enforces DESIGN.md token architecture on .css files and .astro files.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';

export const DEFAULT_OWNER = 'tokens.css';

// Core brand foundation: redefining any of these at :root outside tokens.css is always an error.
export const GUARDED_ROOT_TOKENS = new Set([
    '--font-sans',
    '--font-mono',
    '--color-accent',
    '--color-bg',
    '--color-text',
    '--page-max-width',
]);

// Only these stylesheets may carry backdrop-filter (overlays where blur aids legibility).
export const BLUR_ALLOWED_FILES = new Set(['navigation.css', 'cookie-consent.css', 'dialog.css']);

// Allowed family names and generic/system keywords inside CSS font-family declarations.
export const FONT_ALLOWED = new Set([
    'bebas neue',
    'outfit',
    'caveat',
    // system stack used by --font-sans / --font-hand / --font-mono
    'system-ui',
    '-apple-system',
    'segoe ui',
    'roboto',
    'helvetica neue',
    'arial',
    'noto sans',
    'sans-serif',
    'segoe print',
    'bradley hand',
    'cursive',
    'ui-monospace',
    'sfmono-regular',
    'menlo',
    'monaco',
    'consolas',
    'liberation mono',
    'monospace',
    'inherit',
    'initial',
    'unset',
    'revert',
]);

// Allowed brand families in Google Fonts <link> stylesheets.
export const GOOGLE_FONT_ALLOWED = new Set(['bebas neue', 'outfit', 'caveat']);

export const RULES = Object.freeze({
    'guarded-root-tokens': {
        id: 'guarded-root-tokens',
        title: ':root redefinition of guarded brand tokens outside tokens.css',
        guidance: 'Define core brand tokens solely in frontend/src/styles/tokens.css.',
        strictlyUnbaselined: true,
    },
    'raw-hex-color': {
        id: 'raw-hex-color',
        title: 'raw #hex colors outside tokens.css',
        guidance: 'Use semantic color tokens (e.g. var(--color-text), var(--color-surface)) from tokens.css.',
        strictlyUnbaselined: false,
    },
    'disallowed-backdrop-filter': {
        id: 'disallowed-backdrop-filter',
        title: `backdrop-filter outside ${[...BLUR_ALLOWED_FILES].join(', ')}`,
        guidance:
            'Use solid token surfaces; subtle blur is permitted only in navigation.css, cookie-consent.css, and dialog.css.',
        strictlyUnbaselined: false,
    },
    'disallowed-font-family': {
        id: 'disallowed-font-family',
        title: 'font-family outside Bebas Neue / Outfit / Caveat / system mono',
        guidance: 'Use var(--font-display), var(--font-sans), var(--font-hand), or var(--font-mono).',
        strictlyUnbaselined: false,
    },
    'disallowed-google-fonts': {
        id: 'disallowed-google-fonts',
        title: 'Google Fonts <link> family outside Bebas Neue / Outfit / Caveat',
        guidance: 'Load only Bebas Neue, Outfit, and Caveat from Google Fonts (see DESIGN.md §4).',
        strictlyUnbaselined: false,
    },
    'raw-color-function': {
        id: 'raw-color-function',
        title: 'raw rgb()/rgba()/hsl()/hsla() colors outside tokens.css',
        guidance: 'Use semantic color tokens or color-mix() with tokens from tokens.css.',
        strictlyUnbaselined: false,
    },
    'literal-font-size': {
        id: 'literal-font-size',
        title: 'literal font-size outside var(--text-*) or control tokens',
        guidance:
            'Use var(--text-*) scale tokens (or control tokens like var(--input-font-size), var(--chip-font-size)).',
        strictlyUnbaselined: false,
    },
    'off-grid-spacing': {
        id: 'off-grid-spacing',
        title: 'off-4px spacing on margin/padding/gap properties',
        guidance: 'Use var(--space-*) tokens or 4px/8px grid multiples (e.g. 0.25rem, 0.5rem, 4px, 8px).',
        strictlyUnbaselined: false,
    },
    'raw-border-radius': {
        id: 'raw-border-radius',
        title: 'raw border-radius outside var(--radius-*) and structural keywords (0, 50%, 999px, 9999px)',
        guidance: 'Use var(--radius-xs|sm|md|row|lg|xl|full) or control radius tokens.',
        strictlyUnbaselined: false,
    },
});

const CSS_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert']);
const RADIUS_STRUCTURAL_KEYWORDS = new Set(['0', '0px', '0rem', '50%', '999px', '9999px', 'none', ...CSS_KEYWORDS]);

const ALLOWED_FONT_SIZE_VAR_RE =
    /^var\(\s*--(?:text|chip-font-size|input-font-size|btn-font-size)[\w-]*(?:\s*,[^)]+)?\)$/;
const ALLOWED_RADIUS_VAR_RE = /^var\(\s*--(?:radius|btn-radius|input-radius|chip-radius)[\w-]*(?:\s*,[^)]+)?\)$/;

const SPACING_PROP_RE =
    /(?<![\w-])((?:margin|padding)(?:-(?:top|right|bottom|left|inline(?:-start|-end)?|block(?:-start|-end)?))?|(?:row-|column-)?gap)\s*:\s*([^;}]+)/gi;
const RADIUS_PROP_RE =
    /(?<![\w-])(border-(?:(?:top|bottom)-(?:left|right)-|(?:start|end)-(?:start|end)-)?radius)\s*:\s*([^;}]+)/gi;

export function toPosixPath(filePath) {
    return filePath.split(sep).join('/');
}

/**
 * Replaces CSS comments with same-length whitespace (preserving newlines) so line numbers stay accurate.
 */
export function stripCssComments(css) {
    return css.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

/**
 * Replaces HTML comments with same-length whitespace (preserving newlines) so line numbers stay accurate.
 */
export function stripHtmlComments(html) {
    return html.replace(/<!--[\s\S]*?-->/g, (match) => match.replace(/[^\n]/g, ' '));
}

function lineNumberAt(text, index) {
    let line = 1;
    for (let i = 0; i < index; i += 1) {
        if (text.charCodeAt(i) === 10) line += 1;
    }
    return line;
}

/**
 * Splits a CSS value into top-level whitespace/slash-separated tokens without splitting inside parentheses.
 */
function splitCssValueTokens(value) {
    const tokens = [];
    let current = '';
    let depth = 0;
    for (let i = 0; i < value.length; i += 1) {
        const ch = value[i];
        if (ch === '(') {
            depth += 1;
            current += ch;
        } else if (ch === ')') {
            depth = Math.max(0, depth - 1);
            current += ch;
        } else if (depth === 0 && (/\s/.test(ch) || ch === '/')) {
            if (current.length > 0) {
                tokens.push(current);
                current = '';
            }
        } else {
            current += ch;
        }
    }
    if (current.length > 0) tokens.push(current);
    return tokens;
}

/**
 * Extracts <style>...</style> blocks from an .astro file with 1-based starting line offsets.
 */
export function extractAstroStyleBlocks(raw) {
    const blocks = [];
    const re = /<style[^>]*>([\s\S]*?)<\/style>/gi;
    let match;
    while ((match = re.exec(raw)) !== null) {
        const openTagEnd = match[0].indexOf('>') + 1;
        const bodyStart = match.index + openTagEnd;
        blocks.push({
            text: match[1],
            lineOffset: lineNumberAt(raw, bodyStart) - 1,
        });
    }
    return blocks;
}

function isAllowedFontSize(rawValue) {
    const value = rawValue.replace(/\s*!important\s*$/i, '').trim();
    if (!value) return true;
    const lower = value.toLowerCase();
    if (lower === '0' || lower === '0px' || lower === '0rem' || CSS_KEYWORDS.has(lower)) {
        return true;
    }
    return ALLOWED_FONT_SIZE_VAR_RE.test(value);
}

function findOffGridSpacingToken(rawValue) {
    const cleaned = rawValue.replace(/\s*!important\s*$/i, '').trim();
    // Strip var(...) references so approved spacing tokens (e.g. var(--space-1-5)) are not flagged.
    const withoutVars = cleaned.replace(/var\([^)]*\)/g, ' ');
    for (const m of withoutVars.matchAll(/(-?(?:\d+\.?\d*|\.\d+))(px|rem)\b/gi)) {
        const num = Math.abs(Number.parseFloat(m[1]));
        const unit = m[2].toLowerCase();
        const px = unit === 'rem' ? num * 16 : num;
        const remainder = Math.abs(px - Math.round(px / 4) * 4);
        if (remainder > 0.01) {
            return m[0];
        }
    }
    return null;
}

function findRawBorderRadiusToken(rawValue) {
    const cleaned = rawValue.replace(/\s*!important\s*$/i, '').trim();
    if (!cleaned) return null;
    const tokens = splitCssValueTokens(cleaned);
    for (const token of tokens) {
        const lower = token.toLowerCase();
        if (RADIUS_STRUCTURAL_KEYWORDS.has(lower)) continue;
        if (ALLOWED_RADIUS_VAR_RE.test(token)) continue;
        return token;
    }
    return null;
}

/**
 * Scans a CSS chunk (an entire .css file or an .astro <style> block) and returns rule violations.
 */
export function scanCssChunk(text, file, options = {}) {
    const { ownerFile = DEFAULT_OWNER, checkRootGuard = true, lineOffset = 0 } = options;
    const violations = [];
    const css = stripCssComments(text);
    const base = basename(file);
    const isOwner = base === ownerFile;

    // 1. :root guarded brand token redefinitions (outside tokens.css)
    if (checkRootGuard && !isOwner) {
        const rootRe = /:root(?:\[[^\]]*\])?\s*\{([^}]*)\}/g;
        let rootMatch;
        while ((rootMatch = rootRe.exec(css)) !== null) {
            const body = rootMatch[1];
            const bodyStart = rootMatch.index + rootMatch[0].indexOf('{') + 1;
            for (const token of GUARDED_ROOT_TOKENS) {
                const declRe = new RegExp(`${token.replace(/-/g, '\\-')}\\s*:`);
                const hit = declRe.exec(body);
                if (hit) {
                    violations.push({
                        rule: 'guarded-root-tokens',
                        file,
                        line: lineOffset + lineNumberAt(css, bodyStart + hit.index),
                        value: token,
                    });
                }
            }
        }
    }

    // 2. Raw #hex colors outside tokens.css
    if (!isOwner) {
        for (const m of css.matchAll(/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g)) {
            violations.push({
                rule: 'raw-hex-color',
                file,
                line: lineOffset + lineNumberAt(css, m.index),
                value: m[0],
            });
        }
    }

    // 3. backdrop-filter outside allowed overlay stylesheets
    if (!BLUR_ALLOWED_FILES.has(base)) {
        for (const m of css.matchAll(/(?<![\w-])backdrop-filter\s*:/g)) {
            violations.push({
                rule: 'disallowed-backdrop-filter',
                file,
                line: lineOffset + lineNumberAt(css, m.index),
                value: m[0].trim(),
            });
        }
    }

    // 4. Disallowed font-family declarations
    for (const m of css.matchAll(/(?<![\w-])font-family\s*:\s*([^;}]+)/g)) {
        const stripped = m[1]
            .replace(/\s*!important\s*$/i, '')
            .replace(/var\(\s*--[\w-]+\s*,?/g, '')
            .replace(/\)/g, '');
        const names = stripped
            .split(',')
            .map((n) =>
                n
                    .trim()
                    .replace(/^["']|["']$/g, '')
                    .toLowerCase(),
            )
            .filter(Boolean);
        const bad = names.filter((n) => !FONT_ALLOWED.has(n) && !n.startsWith('--'));
        if (bad.length > 0) {
            violations.push({
                rule: 'disallowed-font-family',
                file,
                line: lineOffset + lineNumberAt(css, m.index),
                value: bad.join(', '),
            });
        }
    }

    // Ratcheted rules (skip tokens.css, which defines the token system itself)
    if (!isOwner) {
        // 5. Raw rgb()/rgba()/hsl()/hsla() colors
        for (const m of css.matchAll(/(?<![\w-])(?:rgba?|hsla?)\s*\(/gi)) {
            violations.push({
                rule: 'raw-color-function',
                file,
                line: lineOffset + lineNumberAt(css, m.index),
                value: `${m[0]}...)`,
            });
        }

        // 6. Literal font-size outside var(--text-*) or control tokens
        for (const m of css.matchAll(/(?<![\w-])font-size\s*:\s*([^;}]+)/gi)) {
            const val = m[1].trim();
            if (!isAllowedFontSize(val)) {
                violations.push({
                    rule: 'literal-font-size',
                    file,
                    line: lineOffset + lineNumberAt(css, m.index),
                    value: val,
                });
            }
        }

        // 7. Off-4px spacing on margin / padding / gap properties
        for (const m of css.matchAll(SPACING_PROP_RE)) {
            const offToken = findOffGridSpacingToken(m[2]);
            if (offToken !== null) {
                violations.push({
                    rule: 'off-grid-spacing',
                    file,
                    line: lineOffset + lineNumberAt(css, m.index),
                    value: `${m[1]}: ${m[2].trim()} (${offToken})`,
                });
            }
        }

        // 8. Raw border-radius outside var(--radius-*) and structural keywords
        for (const m of css.matchAll(RADIUS_PROP_RE)) {
            const badToken = findRawBorderRadiusToken(m[2]);
            if (badToken !== null) {
                violations.push({
                    rule: 'raw-border-radius',
                    file,
                    line: lineOffset + lineNumberAt(css, m.index),
                    value: `${m[1]}: ${m[2].trim()}`,
                });
            }
        }
    }

    return violations;
}

/**
 * Scans Google Fonts <link> tags in an .astro file for families outside Bebas Neue / Outfit / Caveat.
 */
export function scanAstroLinks(raw, file) {
    const violations = [];
    const html = stripHtmlComments(raw);
    const linkRe = /<link\b[^>]*>/gi;
    let match;
    while ((match = linkRe.exec(html)) !== null) {
        const tag = match[0];
        const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
        if (!hrefMatch) continue;
        const href = (hrefMatch[1] ?? hrefMatch[2] ?? '').replace(/&amp;/g, '&');
        if (!href.includes('fonts.googleapis.com')) continue;

        let parsed;
        try {
            parsed = new URL(href);
        } catch {
            continue;
        }
        if (parsed.hostname !== 'fonts.googleapis.com') continue;

        const familyParams = parsed.searchParams.getAll('family');
        const badFamilies = [];
        for (const param of familyParams) {
            // Support both CSS2 (repeated family=Name:wght@...) and v1 (family=Name:400|Other)
            for (const segment of param.split('|')) {
                const familyName = segment.split(':')[0].replace(/\+/g, ' ').trim();
                if (!familyName) continue;
                if (!GOOGLE_FONT_ALLOWED.has(familyName.toLowerCase())) {
                    badFamilies.push(familyName);
                }
            }
        }

        if (badFamilies.length > 0) {
            violations.push({
                rule: 'disallowed-google-fonts',
                file,
                line: lineNumberAt(html, match.index),
                value: badFamilies.join(', '),
            });
        }
    }
    return violations;
}

function collectFiles(dir, exts) {
    const out = [];
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) out.push(...collectFiles(full, exts));
        else if (exts.some((ext) => name.endsWith(ext))) out.push(full);
    }
    return out.sort();
}

/**
 * Scans all .css and .astro files under srcDir and aggregates per-file, per-rule violation counts.
 */
export function scanDirectory({ srcDir, packageRoot, ownerFile = DEFAULT_OWNER }) {
    const violations = [];
    for (const absFile of collectFiles(srcDir, ['.css', '.astro'])) {
        const relFile = toPosixPath(relative(packageRoot, absFile));
        const raw = readFileSync(absFile, 'utf8');
        if (absFile.endsWith('.css')) {
            violations.push(
                ...scanCssChunk(raw, relFile, {
                    ownerFile,
                    checkRootGuard: true,
                }),
            );
        } else {
            violations.push(...scanAstroLinks(raw, relFile));
            for (const block of extractAstroStyleBlocks(raw)) {
                violations.push(
                    ...scanCssChunk(block.text, relFile, {
                        ownerFile,
                        checkRootGuard: true,
                        lineOffset: block.lineOffset,
                    }),
                );
            }
        }
    }

    const countsByFile = {};
    for (const v of violations) {
        if (!countsByFile[v.file]) countsByFile[v.file] = {};
        countsByFile[v.file][v.rule] = (countsByFile[v.file][v.rule] ?? 0) + 1;
    }

    return { violations, countsByFile };
}
