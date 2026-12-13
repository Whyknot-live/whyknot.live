/**
 * Pasted-HTML checks for /tools/inspector: what a search engine and an AI
 * crawler are actually handed by a page's <head>.
 *
 * This is a deliberate, documented head scan rather than DOMParser: the same
 * function runs in the browser and in node:test, so the fixture tests exercise
 * the code the page really uses. It reads <title>, <meta> and <link> tags and
 * stops at </head> when the pasted source has one. It builds no DOM, executes
 * nothing and cannot run a script from the pasted text.
 *
 * Eight checks, pass / warn / fail, no score. Pure in, facts out: nothing is
 * fetched, so a passing page here proves markup, never readership.
 */
import { summarise, type Check, type CheckCounts } from './tool-checks';

export interface HeadFacts {
    title: string | null;
    description: string | null;
    canonical: string | null;
    robots: string | null;
    ogTitle: string | null;
    ogImage: string | null;
    describedBy: string | null;
    markdownAlternate: string | null;
}

export interface MetaReport {
    facts: HeadFacts;
    checks: Check[];
    counts: CheckCounts;
}

const ATTR = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function codePoint(value: string, radix: number): string {
    const code = Number.parseInt(value, radix);
    // Pasted HTML is untrusted: an out-of-range entity must not throw and stop
    // the whole scan, so it is dropped instead.
    return Number.isFinite(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
}

function decodeEntities(value: string): string {
    return value
        .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => codePoint(hex, 16))
        .replace(/&#(\d+);/g, (_, dec: string) => codePoint(dec, 10))
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;|&#39;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&');
}

function attributes(tag: string, name: string): Record<string, string> {
    const body = tag.replace(new RegExp(`^<${name}\\b`, 'i'), '');
    const found: Record<string, string> = {};
    for (const match of body.matchAll(ATTR)) {
        const key = match[1].toLowerCase();
        if (key === '/' || key === '') continue;
        const value = match[2] ?? match[3] ?? match[4] ?? '';
        if (!(key in found)) found[key] = decodeEntities(value);
    }
    return found;
}

function absolute(value: string | null): boolean {
    if (!value) return false;
    try {
        const url = new URL(value);
        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
}

export function inspectHtml(html: string): MetaReport {
    const lower = html.toLowerCase();
    const headEnd = lower.indexOf('</head>');
    const scope = headEnd === -1 ? html : html.slice(0, headEnd);

    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(scope);
    const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() || null : null;

    const metas: Array<Record<string, string>> = [];
    for (const match of scope.matchAll(/<meta\b[^>]*>/gi)) metas.push(attributes(match[0], 'meta'));
    const links: Array<Record<string, string>> = [];
    for (const match of scope.matchAll(/<link\b[^>]*>/gi)) links.push(attributes(match[0], 'link'));

    const metaNamed = (key: string): string | null => {
        for (const meta of metas) {
            const named = (meta.name ?? '').toLowerCase() === key || (meta.property ?? '').toLowerCase() === key;
            if (named && meta.content) return meta.content.trim() || null;
        }
        return null;
    };

    const linkWithRel = (rel: string, type?: string): string | null => {
        for (const link of links) {
            const rels = (link.rel ?? '').toLowerCase().split(/\s+/);
            if (!rels.includes(rel)) continue;
            if (type && (link.type ?? '').toLowerCase() !== type) continue;
            if (link.href) return link.href.trim() || null;
        }
        return null;
    };

    const facts: HeadFacts = {
        title,
        description: metaNamed('description'),
        canonical: linkWithRel('canonical'),
        robots: metaNamed('robots'),
        ogTitle: metaNamed('og:title'),
        ogImage: metaNamed('og:image'),
        describedBy: linkWithRel('describedby'),
        markdownAlternate: linkWithRel('alternate', 'text/markdown'),
    };

    const checks: Check[] = [];

    const titleLength = facts.title?.length ?? 0;
    if (!facts.title) {
        checks.push({
            code: 'TITLE',
            label: 'Page title',
            state: 'fail',
            detail: 'No <title>. Search results and tabs have nothing to show.',
        });
    } else if (titleLength < 15 || titleLength > 65) {
        checks.push({
            code: 'TITLE',
            label: 'Page title',
            state: 'warn',
            detail: `${titleLength} characters. Under 15 leaves it vague; over 65 is usually cut in results.`,
        });
    } else {
        checks.push({ code: 'TITLE', label: 'Page title', state: 'pass', detail: `${titleLength} characters.` });
    }

    const descriptionLength = facts.description?.length ?? 0;
    if (!facts.description) {
        checks.push({ code: 'DESCRIPTION', label: 'Meta description', state: 'fail', detail: 'No meta description.' });
    } else if (descriptionLength < 50 || descriptionLength > 160) {
        checks.push({
            code: 'DESCRIPTION',
            label: 'Meta description',
            state: 'warn',
            detail: `${descriptionLength} characters. 50 to 160 is the range search results usually keep.`,
        });
    } else {
        checks.push({
            code: 'DESCRIPTION',
            label: 'Meta description',
            state: 'pass',
            detail: `${descriptionLength} characters.`,
        });
    }

    if (!facts.canonical) {
        checks.push({
            code: 'CANONICAL',
            label: 'Canonical URL',
            state: 'warn',
            detail: 'No rel="canonical". A search engine will pick a URL itself.',
        });
    } else if (absolute(facts.canonical)) {
        checks.push({ code: 'CANONICAL', label: 'Canonical URL', state: 'pass', detail: facts.canonical });
    } else {
        checks.push({
            code: 'CANONICAL',
            label: 'Canonical URL',
            state: 'warn',
            detail: `"${facts.canonical}" is not absolute. Use the full https URL.`,
        });
    }

    const robots = facts.robots?.toLowerCase() ?? '';
    if (/\b(noindex|none)\b/.test(robots)) {
        checks.push({
            code: 'ROBOTS',
            label: 'Robots meta',
            state: 'fail',
            detail: `"${facts.robots}" keeps the page out of search.`,
        });
    } else if (!facts.robots) {
        checks.push({
            code: 'ROBOTS',
            label: 'Robots meta',
            state: 'pass',
            detail: 'No robots meta: indexable by default.',
        });
    } else {
        checks.push({ code: 'ROBOTS', label: 'Robots meta', state: 'pass', detail: facts.robots });
    }

    if (!facts.ogImage) {
        checks.push({
            code: 'OG_IMAGE',
            label: 'og:image',
            state: 'warn',
            detail: 'No og:image. Shared links fall back to a plain card or no image.',
        });
    } else if (absolute(facts.ogImage)) {
        checks.push({ code: 'OG_IMAGE', label: 'og:image', state: 'pass', detail: facts.ogImage });
    } else {
        checks.push({
            code: 'OG_IMAGE',
            label: 'og:image',
            state: 'warn',
            detail: `"${facts.ogImage}" is not absolute. Most scrapers skip it.`,
        });
    }

    if (facts.ogTitle) {
        checks.push({ code: 'OG_TITLE', label: 'og:title', state: 'pass', detail: facts.ogTitle });
    } else {
        checks.push({
            code: 'OG_TITLE',
            label: 'og:title',
            state: 'warn',
            detail: 'No og:title. Scrapers fall back to the page title.',
        });
    }

    if (!facts.describedBy) {
        checks.push({
            code: 'DESCRIBEDBY',
            label: 'rel="describedby"',
            state: 'warn',
            detail: 'No <link rel="describedby"> pointing at /llms.txt, so the file is only found by guessing its path.',
        });
    } else if (/llms\.txt/i.test(facts.describedBy)) {
        checks.push({ code: 'DESCRIBEDBY', label: 'rel="describedby"', state: 'pass', detail: facts.describedBy });
    } else {
        checks.push({
            code: 'DESCRIBEDBY',
            label: 'rel="describedby"',
            state: 'warn',
            detail: `Points at "${facts.describedBy}", not an llms.txt.`,
        });
    }

    if (facts.markdownAlternate) {
        checks.push({
            code: 'MARKDOWN_ALTERNATE',
            label: 'Markdown alternate',
            state: 'pass',
            detail: facts.markdownAlternate,
        });
    } else {
        checks.push({
            code: 'MARKDOWN_ALTERNATE',
            label: 'Markdown alternate',
            state: 'warn',
            detail: 'No rel="alternate" type="text/markdown". A .md twin is optional, and useful to models.',
        });
    }

    return { facts, checks, counts: summarise(checks) };
}

/** True when the pasted text is an HTML document rather than an llms.txt file. */
export function looksLikeHtml(text: string): boolean {
    const first =
        text
            .replace(/^\uFEFF/, '')
            .trimStart()
            .split('\n')[0] ?? '';
    return /^<(!doctype|html|head|body|title|meta)\b/i.test(first) || /<html[\s>]/i.test(text);
}
