// Pure comparison logic for admin/scripts/sync-tokens.mjs.
//
// The CLI entry point reads the two token files, calls checkTokens(), prints the
// returned report and exits with the returned code. Keeping the comparison here
// means the drift report can be tested without touching the filesystem or calling
// process.exit (see sync-tokens.test.ts).
//
// 5 Dec 2026: the report used to count only custom-property declarations, so a
// drift that touched only a rule body (for example the .card radius) exited 1
// while the summary read "tokens with other values: 0". compareTokens() now also
// counts rule lines that differ, so real drift cannot print all-zero counts.

export const HEADER =
    '/* GENERATED from frontend/src/styles/tokens.css by admin/scripts/sync-tokens.mjs. Edit the frontend file, then run: bun scripts/sync-tokens.mjs --write */\n';

const COMMENT = /\/\*[\s\S]*?\*\//g;

export interface RuleLineSample {
    side: 'frontend' | 'admin';
    line: string;
}

export interface TokenDiff {
    onlyFrontend: string[];
    onlyAdmin: string[];
    changed: string[];
    declarationCount: number;
    ruleLineCount: number;
    ruleLineSamples: RuleLineSample[];
    bodyOnly: boolean;
}

export interface TokenCheckResult {
    exitCode: 0 | 1;
    report: string[];
    diff: TokenDiff | null;
}

// Custom-property declarations as name -> list of values (a token can be declared once per theme selector).
export function declarations(css: string): Map<string, string[]> {
    const map = new Map<string, string[]>();
    const clean = css.replace(COMMENT, '');
    for (const match of clean.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) {
        const list = map.get(match[1]) ?? [];
        list.push(match[2].replace(/\s+/g, ' ').trim());
        map.set(match[1], list);
    }
    return map;
}

// Every non-blank, trimmed line left after removing comments and the generated
// header. Compared as a multiset so an inserted line does not shift and inflate
// the rest of the file.
function bodyLines(css: string, header: string): string[] {
    const body = header && css.startsWith(header) ? css.slice(header.length) : css;
    return body
        .replace(COMMENT, '')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
}

function lineCounts(lines: string[]): Map<string, number> {
    const counts = new Map<string, number>();
    for (const line of lines) counts.set(line, (counts.get(line) ?? 0) + 1);
    return counts;
}

export function compareTokens(source: string, actual: string, header: string = HEADER): TokenDiff {
    const front = declarations(source);
    const admin = declarations(actual);
    const onlyFrontend = [...front.keys()].filter((key) => !admin.has(key));
    const onlyAdmin = [...admin.keys()].filter((key) => !front.has(key));
    const changed = [...front.keys()].filter(
        (key) => admin.has(key) && JSON.stringify(front.get(key)) !== JSON.stringify(admin.get(key)),
    );

    const frontLines = lineCounts(bodyLines(source, ''));
    const adminLines = lineCounts(bodyLines(actual, header));

    let ruleLineCount = 0;
    const ruleLineSamples: RuleLineSample[] = [];
    for (const [line, count] of frontLines) {
        const extra = count - (adminLines.get(line) ?? 0);
        if (extra > 0) {
            ruleLineCount += extra;
            if (ruleLineSamples.length < 5) ruleLineSamples.push({ side: 'frontend', line });
        }
    }
    for (const [line, count] of adminLines) {
        const extra = count - (frontLines.get(line) ?? 0);
        if (extra > 0) {
            ruleLineCount += extra;
            if (ruleLineSamples.length < 5) ruleLineSamples.push({ side: 'admin', line });
        }
    }

    const declarationCount = onlyFrontend.length + onlyAdmin.length + changed.length;
    return {
        onlyFrontend,
        onlyAdmin,
        changed,
        declarationCount,
        ruleLineCount,
        ruleLineSamples,
        bodyOnly: declarationCount === 0 && ruleLineCount > 0,
    };
}

function nameSample(list: string[]): string {
    if (!list.length) return '';
    return `  ${list.slice(0, 12).join(', ')}${list.length > 12 ? `, ... (+${list.length - 12})` : ''}`;
}

function truncate(line: string): string {
    return line.length > 100 ? `${line.slice(0, 97)}...` : line;
}

export function formatReport(diff: TokenDiff): string[] {
    const lines = [
        'tokens-sync: WARN admin/src/styles/tokens.css differs from frontend/src/styles/tokens.css',
        `  tokens only in frontend: ${diff.onlyFrontend.length}${nameSample(diff.onlyFrontend)}`,
        `  tokens only in admin:    ${diff.onlyAdmin.length}${nameSample(diff.onlyAdmin)}`,
        `  tokens with other values: ${diff.changed.length}${nameSample(diff.changed)}`,
        `  rule lines that differ: ${diff.ruleLineCount}`,
    ];
    for (const sample of diff.ruleLineSamples) {
        lines.push(`    ${sample.side === 'frontend' ? 'frontend:' : 'admin:   '} ${truncate(sample.line)}`);
    }
    if (diff.bodyOnly) {
        lines.push('  the difference is in rule bodies, not custom properties');
    } else if (diff.ruleLineCount === 0) {
        lines.push('  the files differ only in whitespace, comments or line order');
    }
    lines.push('  Review, then run: bun scripts/sync-tokens.mjs --write   (replaces the whole admin file)');
    return lines;
}

export function checkTokens(source: string, actual: string, header: string = HEADER): TokenCheckResult {
    if (actual === header + source) {
        return { exitCode: 0, report: [], diff: null };
    }
    const diff = compareTokens(source, actual, header);
    return { exitCode: 1, report: formatReport(diff), diff };
}
