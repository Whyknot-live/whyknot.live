/**
 * llms.txt structural checks for /tools/inspector (llms.txt v2.1, llmstxt.org).
 *
 * Eight checks, each pass / warn / fail with a stable code and, where possible,
 * the line the finding points at. No score: the spec allows optional sections,
 * so a single number would flatten "optional but absent" into "wrong".
 *
 * Pure text in, facts out. It never fetches the file, so it cannot and does not
 * claim that any AI system reads or cites the site — the page prints that limit.
 */
import { summarise, type Check, type CheckCounts } from './tool-checks';

export interface LlmsReport {
    checks: Check[];
    counts: CheckCounts;
    /** The H1 of the file, when it has one, for the page to show back. */
    title: string | null;
    linkCount: number;
}

const BULLET = /^\s*[-*]\s+/;
const LINK_ENTRY = /^\s*[-*]\s+\[[^\]]+\]\(\s*[^)\s]+\s*\)(\s*:\s*.*)?$/;
const ANY_LINK = /\[[^\]]*\]\(([^)]*)\)/g;

function firstContentLine(lines: string[]): number {
    return lines.findIndex((line) => line.trim().length > 0);
}

function truncate(text: string, max = 64): string {
    const trimmed = text.trim();
    return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

export function checkLlmsTxt(input: string): LlmsReport {
    const text = (input.charCodeAt(0) === 0xfeff ? input.slice(1) : input).replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    const checks: Check[] = [];
    const start = firstContentLine(lines);

    // 1. The file has to be Markdown. The common real-world breakage is a soft
    //    404 or an SPA catch-all answering /llms.txt with the HTML page shell.
    const firstLine = start === -1 ? '' : lines[start];
    const looksHtml = /^\s*<(!doctype|html|head|body|title|meta)\b/i.test(firstLine) || /<html[\s>]/i.test(text);
    if (text.trim().length === 0) {
        checks.push({ code: 'NOT_HTML', label: 'Markdown, not HTML', state: 'fail', detail: 'The file is empty.' });
    } else if (looksHtml) {
        checks.push({
            code: 'NOT_HTML',
            label: 'Markdown, not HTML',
            state: 'fail',
            detail: 'This is an HTML page, not Markdown. A soft 404 or an SPA catch-all is probably answering /llms.txt with the site shell.',
            line: start + 1,
        });
    } else {
        checks.push({ code: 'NOT_HTML', label: 'Markdown, not HTML', state: 'pass', detail: 'Reads as Markdown.' });
    }

    // 2. The H1 is the only required section in the spec.
    const h1 = lines.map((line, index) => ({ line, index })).filter(({ line }) => /^#\s+\S/.test(line));
    const title = h1.length > 0 ? h1[0].line.replace(/^#\s+/, '').trim() : null;
    if (h1.length === 0) {
        checks.push({
            code: 'H1_REQUIRED',
            label: 'One H1',
            state: 'fail',
            detail: 'No H1. The project name heading is the one required section.',
        });
    } else if (h1.length > 1) {
        checks.push({
            code: 'H1_REQUIRED',
            label: 'One H1',
            state: 'warn',
            detail: `${h1.length} H1 headings. Keep one at the top; the rest belong in H2 sections.`,
            line: h1[1].index + 1,
        });
    } else {
        checks.push({
            code: 'H1_REQUIRED',
            label: 'One H1',
            state: 'pass',
            detail: `H1: ${truncate(h1[0].line)}`,
            line: h1[0].index + 1,
        });
    }

    // 3. A blockquote summary directly under the H1. Optional in the spec, and
    //    the part most readers show first, so absent is a warning, not a failure.
    const h1Index = h1.length > 0 ? h1[0].index : -1;
    const firstSection = lines.findIndex((line, index) => index > h1Index && /^##\s+\S/.test(line));
    const summaryAt = lines.findIndex(
        (line, index) => /^\s*>\s*\S/.test(line) && index > h1Index && (firstSection === -1 || index < firstSection),
    );
    if (h1Index === -1) {
        checks.push({
            code: 'BLOCKQUOTE_SUMMARY',
            label: 'Summary blockquote',
            state: 'warn',
            detail: 'No summary to check without an H1.',
        });
    } else if (summaryAt === -1) {
        checks.push({
            code: 'BLOCKQUOTE_SUMMARY',
            label: 'Summary blockquote',
            state: 'warn',
            detail: 'No blockquote under the H1. It is optional, but it is the line most readers show first.',
        });
    } else {
        checks.push({
            code: 'BLOCKQUOTE_SUMMARY',
            label: 'Summary blockquote',
            state: 'pass',
            detail: truncate(lines[summaryAt].replace(/^\s*>\s*/, '')),
            line: summaryAt + 1,
        });
    }

    // 4. Base URL: optional, but when written it has to be absolute.
    const baseAt = lines.findIndex((line) => /^base url\s*:/i.test(line));
    if (baseAt === -1) {
        checks.push({
            code: 'BASE_URL',
            label: 'Base URL',
            state: 'pass',
            detail: 'No Base URL line (optional). Relative links resolve against the file’s own location.',
        });
    } else {
        const value = lines[baseAt].replace(/^base url\s*:/i, '').trim();
        const absolute = /^https?:\/\/\S+$/i.test(value) && isUrl(value);
        checks.push({
            code: 'BASE_URL',
            label: 'Base URL',
            state: absolute ? 'pass' : 'fail',
            detail: absolute ? value : `"${value}" is not an absolute http(s) URL.`,
            line: baseAt + 1,
        });
    }

    // 5. H2 sections are where the link lists live.
    const sections = lines.filter((line) => /^##\s+\S/.test(line)).length;
    checks.push({
        code: 'SECTIONS',
        label: 'H2 sections',
        state: sections > 0 ? 'pass' : 'warn',
        detail:
            sections > 0
                ? `${sections} section${sections === 1 ? '' : 's'}.`
                : 'No H2 sections, so the file lists nothing.',
    });

    // 6. At least one link entry: the file's whole job is pointing at things.
    const entries = lines.filter((line) => LINK_ENTRY.test(line)).length;
    checks.push({
        code: 'LINKS_PRESENT',
        label: 'Link entries',
        state: entries > 0 ? 'pass' : 'fail',
        detail:
            entries > 0
                ? `${entries} link ${entries === 1 ? 'entry' : 'entries'}.`
                : 'No `- [name](url)` entries found.',
    });

    // 7. Every bullet in the list has to be the spec's link shape, not prose.
    const bullets = lines.map((line, index) => ({ line, index })).filter(({ line }) => BULLET.test(line));
    const malformed = bullets.filter(({ line }) => !LINK_ENTRY.test(line));
    if (bullets.length === 0) {
        checks.push({ code: 'LINK_FORM', label: 'Link list shape', state: 'warn', detail: 'No list items to check.' });
    } else if (malformed.length > 0) {
        checks.push({
            code: 'LINK_FORM',
            label: 'Link list shape',
            state: 'fail',
            detail: `${malformed.length} bullet${malformed.length === 1 ? '' : 's'} do not match \`- [name](url): notes\`: ${truncate(malformed[0].line.trim())}`,
            line: malformed[0].index + 1,
        });
    } else {
        checks.push({
            code: 'LINK_FORM',
            label: 'Link list shape',
            state: 'pass',
            detail: `${bullets.length} bullets, all in the spec's shape.`,
        });
    }

    // 8. Targets: a placeholder is a broken link; repeats are usually a copy-paste slip.
    const targets: Array<{ target: string; line: number }> = [];
    lines.forEach((line, index) => {
        for (const match of line.matchAll(ANY_LINK)) targets.push({ target: match[1].trim(), line: index + 1 });
    });
    const broken = targets.find(({ target }) => target === '' || target === '#' || /^javascript:/i.test(target));
    const seen = new Set<string>();
    const repeated = targets.find(({ target }) => {
        if (seen.has(target)) return true;
        seen.add(target);
        return false;
    });
    if (broken) {
        checks.push({
            code: 'LINK_TARGET',
            label: 'Link targets',
            state: 'fail',
            detail: 'A link points nowhere (empty target or "#").',
            line: broken.line,
        });
    } else if (repeated) {
        checks.push({
            code: 'LINK_TARGET',
            label: 'Link targets',
            state: 'warn',
            detail: `A target repeats: ${truncate(repeated.target)}`,
            line: repeated.line,
        });
    } else {
        checks.push({
            code: 'LINK_TARGET',
            label: 'Link targets',
            state: 'pass',
            detail:
                targets.length > 0
                    ? `${targets.length} target${targets.length === 1 ? '' : 's'}, none empty or repeated.`
                    : 'No links to check.',
        });
    }

    return { checks, counts: summarise(checks), title, linkCount: targets.length };
}

function isUrl(value: string): boolean {
    try {
        new URL(value);
        return true;
    } catch {
        return false;
    }
}
