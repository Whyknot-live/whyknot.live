import { readFileSync } from 'node:fs';

/**
 * Shared lightweight source-scanning helpers for guard tests.
 * Uses only Node built-ins so packages add zero third-party dependencies.
 */

export function readSource(baseUrl: string, relPath: string): string {
    return readFileSync(new URL(relPath, baseUrl), 'utf8');
}

function preserveNewlines(text: string): string {
    return text.replace(/[^\n]/g, ' ');
}

const REGEX_PREV_TOKENS = new Set([
    '',
    '(',
    '[',
    '{',
    ',',
    ';',
    ':',
    '=',
    '!',
    '&',
    '|',
    '?',
    '+',
    '-',
    '*',
    '%',
    '^',
    '~',
    '<',
    '>',
    '\n',
]);

const REGEX_PREV_KEYWORDS = new Set([
    'return',
    'case',
    'throw',
    'in',
    'of',
    'typeof',
    'void',
    'delete',
    'new',
    'yield',
    'await',
    'else',
    'do',
]);

function canStartRegex(source: string, index: number): boolean {
    let i = index - 1;
    while (i >= 0 && (source[i] === ' ' || source[i] === '\t' || source[i] === '\r')) i--;
    if (i < 0) return true;
    const ch = source[i];
    if (REGEX_PREV_TOKENS.has(ch)) return true;
    if (/[a-zA-Z0-9_$]/.test(ch)) {
        let start = i;
        while (start > 0 && /[a-zA-Z0-9_$]/.test(source[start - 1])) start--;
        const word = source.slice(start, i + 1);
        return REGEX_PREV_KEYWORDS.has(word);
    }
    return false;
}

/**
 * Strips TypeScript/JavaScript line (`//`) and block (`/* ... *\/`) comments
 * while preserving string literals, template literals, regex literals, and line breaks.
 */
export function stripJsComments(source: string): string {
    const out: string[] = [];
    const len = source.length;
    let i = 0;

    while (i < len) {
        const ch = source[i];
        const next = i + 1 < len ? source[i + 1] : '';

        // Single- or double-quoted string literal
        if (ch === "'" || ch === '"') {
            const quote = ch;
            let j = i + 1;
            while (j < len) {
                if (source[j] === '\\') {
                    j += 2;
                    continue;
                }
                if (source[j] === quote) {
                    j++;
                    break;
                }
                if (source[j] === '\n') break;
                j++;
            }
            out.push(source.slice(i, j));
            i = j;
            continue;
        }

        // Template literal (tracks nested ${...} expressions)
        if (ch === '`') {
            let j = i + 1;
            let exprDepth = 0;
            while (j < len) {
                if (source[j] === '\\') {
                    j += 2;
                    continue;
                }
                if (exprDepth === 0) {
                    if (source[j] === '`') {
                        j++;
                        break;
                    }
                    if (source[j] === '$' && source[j + 1] === '{') {
                        exprDepth = 1;
                        j += 2;
                        continue;
                    }
                    j++;
                } else {
                    if (source[j] === '{') exprDepth++;
                    else if (source[j] === '}') exprDepth--;
                    j++;
                }
            }
            out.push(source.slice(i, j));
            i = j;
            continue;
        }

        // Line comment
        if (ch === '/' && next === '/') {
            let j = i + 2;
            while (j < len && source[j] !== '\n') j++;
            out.push(preserveNewlines(source.slice(i, j)));
            i = j;
            continue;
        }

        // Block comment
        if (ch === '/' && next === '*') {
            let j = i + 2;
            while (j < len && !(source[j] === '*' && source[j + 1] === '/')) j++;
            j = Math.min(len, j + 2);
            out.push(preserveNewlines(source.slice(i, j)));
            i = j;
            continue;
        }

        // Regex literal
        if (ch === '/' && canStartRegex(source, i)) {
            let j = i + 1;
            let inClass = false;
            let closed = false;
            while (j < len && source[j] !== '\n') {
                if (source[j] === '\\') {
                    j += 2;
                    continue;
                }
                if (source[j] === '[') inClass = true;
                else if (source[j] === ']') inClass = false;
                else if (source[j] === '/' && !inClass) {
                    j++;
                    while (j < len && /[a-z]/i.test(source[j])) j++;
                    closed = true;
                    break;
                }
                j++;
            }
            if (closed) {
                out.push(source.slice(i, j));
                i = j;
                continue;
            }
        }

        out.push(ch);
        i++;
    }

    return out.join('');
}

/**
 * Strips CSS block comments (`/* ... *\/`) while preserving string literals and line breaks.
 */
export function stripCssComments(source: string): string {
    const out: string[] = [];
    const len = source.length;
    let i = 0;

    while (i < len) {
        const ch = source[i];
        const next = i + 1 < len ? source[i + 1] : '';

        if (ch === "'" || ch === '"') {
            const quote = ch;
            let j = i + 1;
            while (j < len) {
                if (source[j] === '\\') {
                    j += 2;
                    continue;
                }
                if (source[j] === quote) {
                    j++;
                    break;
                }
                j++;
            }
            out.push(source.slice(i, j));
            i = j;
            continue;
        }

        if (ch === '/' && next === '*') {
            let j = i + 2;
            while (j < len && !(source[j] === '*' && source[j + 1] === '/')) j++;
            j = Math.min(len, j + 2);
            out.push(preserveNewlines(source.slice(i, j)));
            i = j;
            continue;
        }

        out.push(ch);
        i++;
    }

    return out.join('');
}

/**
 * Strips HTML comments (`<!-- ... -->`) while preserving line breaks.
 */
export function stripHtmlComments(source: string): string {
    return source.replace(/<!--[\s\S]*?-->/g, preserveNewlines);
}

/**
 * Strips comments from an Astro or HTML file while preserving line breaks:
 * - Frontmatter (`--- ... ---`): JS/TS comments
 * - `<script ...>...</script>`: JS/TS comments
 * - `<style ...>...</style>`: CSS comments
 * - Template markup: HTML `<!-- ... -->` and JSX `{/* ... *\/}` comments
 */
export function stripAstroComments(source: string): string {
    let body = source;
    let prefix = '';

    const fmMatch = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---(?=[ \t]*(?:\r?\n|$))/.exec(source);
    if (fmMatch) {
        const fullFm = fmMatch[0];
        const inner = fmMatch[1];
        const openEnd = fullFm.indexOf('\n') + 1;
        const closeStart = fullFm.lastIndexOf('\n---');
        prefix = fullFm.slice(0, openEnd) + stripJsComments(inner) + fullFm.slice(closeStart);
        body = source.slice(fullFm.length);
    }

    const placeholders: string[] = [];
    const hold = (text: string): string => {
        const idx = placeholders.push(text) - 1;
        return `@@ASTRO_BLOCK_${idx}@@`;
    };

    body = body.replace(
        /(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi,
        (_m, open: string, inner: string, close: string) => hold(open + stripJsComments(inner) + close),
    );
    body = body.replace(
        /(<style\b[^>]*>)([\s\S]*?)(<\/style\s*>)/gi,
        (_m, open: string, inner: string, close: string) => hold(open + stripCssComments(inner) + close),
    );

    body = stripHtmlComments(body);
    body = body.replace(/\{\/\*[\s\S]*?\*\/\}/g, preserveNewlines);

    body = body.replace(/@@ASTRO_BLOCK_(\d+)@@/g, (_m, idx: string) => placeholders[Number(idx)]);
    return prefix + body;
}

/**
 * Scans forward from `openIndex` (pointing at `openChar`) and returns the balanced substring
 * including both delimiters, skipping string/template/comment literals.
 */
export function extractBalancedBlock(
    source: string,
    openIndex: number,
    openChar: '(' | '{' | '[' = '{',
    closeChar: ')' | '}' | ']' = '}',
): string | null {
    if (openIndex < 0 || openIndex >= source.length || source[openIndex] !== openChar) {
        return null;
    }

    const len = source.length;
    let depth = 0;
    let i = openIndex;

    while (i < len) {
        const ch = source[i];
        const next = i + 1 < len ? source[i + 1] : '';

        if (ch === "'" || ch === '"' || ch === '`') {
            const quote = ch;
            i++;
            while (i < len) {
                if (source[i] === '\\') {
                    i += 2;
                    continue;
                }
                if (source[i] === quote) {
                    i++;
                    break;
                }
                i++;
            }
            continue;
        }

        if (ch === '/' && next === '/') {
            i += 2;
            while (i < len && source[i] !== '\n') i++;
            continue;
        }

        if (ch === '/' && next === '*') {
            i += 2;
            while (i < len && !(source[i] === '*' && source[i + 1] === '/')) i++;
            i = Math.min(len, i + 2);
            continue;
        }

        if (ch === openChar) {
            depth++;
        } else if (ch === closeChar) {
            depth--;
            if (depth === 0) {
                return source.slice(openIndex, i + 1);
            }
        }
        i++;
    }

    return null;
}

/**
 * Locates a call expression matching `marker` (which should match up to or including `(`)
 * in comment-stripped JS/TS source and returns the full balanced call text.
 */
export function extractCallExpression(source: string, marker: string | RegExp, fromIndex = 0): string | null {
    const clean = stripJsComments(source);
    let matchIndex = -1;
    let searchStart = fromIndex;

    if (typeof marker === 'string') {
        matchIndex = clean.indexOf(marker, fromIndex);
        if (matchIndex === -1) return null;
        searchStart = matchIndex;
    } else {
        const flags = marker.flags.replace(/g/g, '');
        const re = new RegExp(marker.source, flags);
        const m = re.exec(clean.slice(fromIndex));
        if (!m) return null;
        matchIndex = fromIndex + m.index;
        searchStart = matchIndex;
    }

    const openParen = clean.indexOf('(', searchStart);
    if (openParen === -1) return null;
    const balanced = extractBalancedBlock(clean, openParen, '(', ')');
    if (!balanced) return null;
    return clean.slice(matchIndex, openParen) + balanced;
}

/**
 * Extracts all balanced call expressions whose callee matches `calleePattern`
 * (for example `/\bconsole\.(?:log|warn|error)\s*\(/g`).
 */
export function extractAllCallExpressions(source: string, calleePattern: RegExp): string[] {
    const clean = stripJsComments(source);
    const flags = calleePattern.flags.includes('g') ? calleePattern.flags : `${calleePattern.flags}g`;
    const re = new RegExp(calleePattern.source, flags);
    const results: string[] = [];

    for (const match of clean.matchAll(re)) {
        const start = match.index ?? -1;
        if (start < 0) continue;
        const openParen = clean.indexOf('(', start);
        if (openParen === -1) continue;
        const balanced = extractBalancedBlock(clean, openParen, '(', ')');
        if (!balanced) continue;
        results.push(clean.slice(start, openParen) + balanced);
    }

    return results;
}

/**
 * Extracts a function or object block starting at `signaturePattern` through its balanced `{ ... }`.
 */
export function extractBlock(source: string, signaturePattern: string | RegExp, fromIndex = 0): string | null {
    const clean = stripJsComments(source);
    let start = -1;

    if (typeof signaturePattern === 'string') {
        start = clean.indexOf(signaturePattern, fromIndex);
    } else {
        const re = new RegExp(signaturePattern.source, signaturePattern.flags.replace(/g/g, ''));
        const m = re.exec(clean.slice(fromIndex));
        if (m) start = fromIndex + m.index;
    }

    if (start === -1) return null;
    const openBrace = clean.indexOf('{', start);
    if (openBrace === -1) return null;
    const balanced = extractBalancedBlock(clean, openBrace, '{', '}');
    if (!balanced) return null;
    return clean.slice(start, openBrace) + balanced;
}

/**
 * Extracts every argument expression passed to `.collection(...)` (with optional generic type args)
 * after stripping JS/TS comments. Preserves quotes/backticks/identifiers so callers can inspect
 * single-quoted, double-quoted, template-literal, and identifier arguments uniformly.
 */
export function extractCollectionArgs(source: string): string[] {
    const clean = stripJsComments(source);
    const args: string[] = [];
    const re = /\.collection\s*(?:<[^>]*>)?\s*\(/g;

    for (const match of clean.matchAll(re)) {
        const start = match.index ?? -1;
        if (start < 0) continue;
        const openParen = clean.indexOf('(', start + match[0].length - 1);
        if (openParen === -1) continue;
        const balanced = extractBalancedBlock(clean, openParen, '(', ')');
        if (!balanced) continue;
        args.push(balanced.slice(1, -1).trim());
    }

    return args;
}

/**
 * Extracts every statement targeting `collection('<collectionName>')` (single, double, or template
 * quoted) in comment-stripped JS/TS source, bounded to the end of its chained call expression.
 */
export function extractCollectionStatements(source: string, collectionName: string): string[] {
    const clean = stripJsComments(source);
    const escaped = collectionName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`collection\\s*(?:<[^>]*>)?\\s*\\(\\s*(['"\`])${escaped}\\1\\s*\\)`, 'g');
    const statements: string[] = [];

    for (const match of clean.matchAll(re)) {
        const start = match.index ?? -1;
        if (start < 0) continue;
        let end = start + match[0].length;

        // Advance through chained property accesses and balanced call expressions (e.g. .createIndex(...))
        while (end < clean.length) {
            let cursor = end;
            while (cursor < clean.length && /\s/.test(clean[cursor])) cursor++;
            if (clean[cursor] !== '.') break;
            cursor++;
            while (cursor < clean.length && /[a-zA-Z0-9_$]/.test(clean[cursor])) cursor++;
            while (cursor < clean.length && /\s/.test(clean[cursor])) cursor++;
            if (clean[cursor] === '(') {
                const call = extractBalancedBlock(clean, cursor, '(', ')');
                if (!call) break;
                end = cursor + call.length;
            } else {
                end = cursor;
            }
        }

        statements.push(clean.slice(start, end));
    }

    return statements;
}

/**
 * Extracts all balanced CSS rule blocks (`selector { ... }`) whose selector text matches
 * `selectorPattern`, after stripping CSS comments.
 */
export function extractCssRuleBlocks(css: string, selectorPattern: RegExp): string[] {
    const clean = stripCssComments(css);
    const blocks: string[] = [];
    let i = 0;

    while (i < clean.length) {
        const openBrace = clean.indexOf('{', i);
        if (openBrace === -1) break;
        const headerStart = Math.max(clean.lastIndexOf('}', openBrace), clean.lastIndexOf(';', openBrace)) + 1;
        const selector = clean.slice(headerStart, openBrace).trim();
        const body = extractBalancedBlock(clean, openBrace, '{', '}');
        if (!body) break;

        if (selector.startsWith('@media') || selector.startsWith('@supports') || selector.startsWith('@layer')) {
            if (selectorPattern.test(selector)) {
                blocks.push(`${selector} ${body}`);
            }
            const inner = body.slice(1, -1);
            blocks.push(...extractCssRuleBlocks(inner, selectorPattern));
        } else if (selectorPattern.test(selector)) {
            blocks.push(`${selector} ${body}`);
        }

        i = openBrace + body.length;
    }

    return blocks;
}
