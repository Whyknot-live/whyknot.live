import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_TITLE, formatPageTitle } from './head-meta';

const headPath = fileURLToPath(new URL('../components/Head.astro', import.meta.url));
const layoutPath = fileURLToPath(new URL('../layouts/Layout.astro', import.meta.url));
const pagesDir = fileURLToPath(new URL('../pages', import.meta.url));

const headSource = readFileSync(headPath, 'utf8');
const layoutSource = readFileSync(layoutPath, 'utf8');

function walkAstroPages(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
            out.push(...walkAstroPages(full));
        } else if (entry.isFile() && entry.name.endsWith('.astro')) {
            out.push(full);
        }
    }
    return out.sort();
}

function extractLayoutTag(source: string): string | null {
    const match = source.match(/<Layout\b([\s\S]*?)>/);
    return match ? match[1] : null;
}

function extractStringConst(source: string, name: string): string | null {
    // Match single-quoted, double-quoted, or template literal without interpolation
    const patterns = [
        new RegExp(`const\\s+${name}\\s*=\\s*\\n?\\s*'([^']*)'`),
        new RegExp(`const\\s+${name}\\s*=\\s*\\n?\\s*"([^"]*)"`),
        new RegExp(`const\\s+${name}\\s*=\\s*\\n?\\s*\`([^\`]*)\``),
    ];
    for (const pattern of patterns) {
        const match = source.match(pattern);
        if (match) return match[1];
    }
    return null;
}

function extractLayoutProp(source: string, layoutAttrs: string, prop: string): string | null {
    const attrPattern = new RegExp(
        `${prop}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{([^}]*)\\})`,
    );
    const match = layoutAttrs.match(attrPattern);
    if (!match) return null;
    if (match[1] !== undefined) return match[1];
    if (match[2] !== undefined) return match[2];
    const expr = match[3].trim();
    if (/^[A-Za-z_$][\w$]*$/.test(expr)) {
        return extractStringConst(source, expr);
    }
    return null;
}

const astroPages = walkAstroPages(pagesDir);

describe('formatPageTitle', () => {
    it('returns the pipe-separated default title when omitted or blank', () => {
        assert.strictEqual(formatPageTitle(), DEFAULT_TITLE);
        assert.strictEqual(formatPageTitle(''), DEFAULT_TITLE);
        assert.strictEqual(formatPageTitle('   '), DEFAULT_TITLE);
        assert.strictEqual(formatPageTitle('WhyKnot'), DEFAULT_TITLE);
        assert.strictEqual(DEFAULT_TITLE, 'WhyKnot | Discover websites worth finding');
    });

    it('preserves root homepage titles that begin with WhyKnot |', () => {
        assert.strictEqual(
            formatPageTitle('WhyKnot | Discover websites worth a click'),
            'WhyKnot | Discover websites worth a click',
        );
    });

    it('appends | WhyKnot to plain non-root page titles', () => {
        assert.strictEqual(formatPageTitle('About'), 'About | WhyKnot');
        assert.strictEqual(formatPageTitle('OG card maker | Tools'), 'OG card maker | Tools | WhyKnot');
    });

    it('never duplicates the | WhyKnot suffix', () => {
        assert.strictEqual(formatPageTitle('Pricing | WhyKnot'), 'Pricing | WhyKnot');
        assert.strictEqual(formatPageTitle('About |  WhyKnot'), 'About | WhyKnot');
        assert.strictEqual(
            formatPageTitle('OG card maker | Tools | WhyKnot'),
            'OG card maker | Tools | WhyKnot',
        );
    });

    it('normalizes legacy hyphen or dash separators before WhyKnot', () => {
        assert.strictEqual(formatPageTitle('Privacy Policy - WhyKnot'), 'Privacy Policy | WhyKnot');
        assert.strictEqual(formatPageTitle('Design System — WhyKnot'), 'Design System | WhyKnot');
    });
});

describe('Head.astro and Layout.astro metadata hygiene', () => {
    it('normalizes title through formatPageTitle and applies it to title, og:title, and twitter:title', () => {
        assert.ok(headSource.includes('formatPageTitle'), 'Head.astro imports formatPageTitle');
        assert.ok(headSource.includes('<title>{resolvedTitle}</title>'));
        assert.ok(headSource.includes('<meta property="og:title" content={resolvedTitle} />'));
        assert.ok(headSource.includes('<meta name="twitter:title" content={resolvedTitle} />'));
    });

    it('emits no obsolete search, US geo, keywords, or invalid http-equiv security tags', () => {
        const bannedPatterns = [
            /name=["']keywords["']/i,
            /name=["']revisit-after["']/i,
            /name=["']rating["']/i,
            /name=["']distribution["']/i,
            /name=["']language["']/i,
            /name=["']geo\.region["']/i,
            /name=["']geo\.placename["']/i,
            /http-equiv=["']X-Content-Type-Options["']/i,
            /http-equiv=["']X-XSS-Protection["']/i,
        ];
        for (const pattern of bannedPatterns) {
            assert.strictEqual(
                pattern.test(headSource),
                false,
                `Head.astro must not emit obsolete tag matching ${pattern}`,
            );
        }
    });

    it('retains valid referrer metadata in Head.astro and lang="en" in Layout.astro', () => {
        assert.ok(
            headSource.includes('<meta name="referrer" content="strict-origin-when-cross-origin" />'),
            'Head.astro keeps strict-origin-when-cross-origin referrer policy',
        );
        assert.ok(layoutSource.includes('<html lang="en">'), 'Layout.astro keeps html lang="en"');
    });

    it('removes unused keywords prop from Head.astro and Layout.astro', () => {
        assert.strictEqual(/\bkeywords\b/.test(headSource), false, 'Head.astro has no keywords prop');
        assert.strictEqual(/\bkeywords\b/.test(layoutSource), false, 'Layout.astro has no keywords prop');
    });
});

describe('page metadata contracts across frontend/src/pages/', () => {
    it('scans all Astro pages under frontend/src/pages/', () => {
        assert.ok(astroPages.length >= 55, `Expected >= 55 Astro pages, found ${astroPages.length}`);
    });

    it('never passes unused keywords props from any page', () => {
        for (const file of astroPages) {
            const rel = relative(pagesDir, file);
            const source = readFileSync(file, 'utf8');
            const layoutAttrs = extractLayoutTag(source);
            if (!layoutAttrs) continue;
            assert.strictEqual(
                /\bkeywords\s*=/.test(layoutAttrs),
                false,
                `${rel} must not pass unused keywords prop`,
            );
        }
    });

    it('uses standardized | WhyKnot titles with no hyphens, sub-brand suffixes, or exclamation marks', () => {
        const bannedSubBrandRe =
            /WhyKnot\s+(?:tools|Collection|Maker|Screener|launches|5-3-1)\b/i;

        for (const file of astroPages) {
            const rel = relative(pagesDir, file);
            const source = readFileSync(file, 'utf8');
            const layoutAttrs = extractLayoutTag(source);
            if (!layoutAttrs) continue;

            const title = extractLayoutProp(source, layoutAttrs, 'title');
            if (!title) continue;

            assert.strictEqual(title.includes('!'), false, `${rel} title must not contain "!": ${title}`);
            assert.strictEqual(
                /[-–—]\s*WhyKnot$/.test(title),
                false,
                `${rel} title must use pipe separator, not hyphen: ${title}`,
            );
            assert.strictEqual(
                bannedSubBrandRe.test(title),
                false,
                `${rel} title must not use non-standard sub-brand suffix: ${title}`,
            );

            if (rel === 'index.astro') {
                assert.strictEqual(title, 'WhyKnot | Discover websites worth a click');
            } else {
                assert.ok(
                    title.endsWith('| WhyKnot'),
                    `${rel} title must end with "| WhyKnot", got: ${title}`,
                );
            }
        }
    });

    it('defines declarative static meta descriptions within length bounds and without exclamation marks', () => {
        const expandedPages = new Set([
            '404.astro',
            'careers.astro',
            'contact.astro',
            'launch-status/index.astro',
            'newsletter/confirm.astro',
            'payment/failure.astro',
            'screener/scan.astro',
        ]);

        for (const file of astroPages) {
            const rel = relative(pagesDir, file);
            const source = readFileSync(file, 'utf8');
            const layoutAttrs = extractLayoutTag(source);
            if (!layoutAttrs) continue;

            const description = extractLayoutProp(source, layoutAttrs, 'description');
            // Skip dynamic template literals that interpolate runtime fields (e.g. `${maker.name}: ${maker.bio}`)
            if (!description || description.includes('${')) continue;

            assert.strictEqual(
                description.includes('!'),
                false,
                `${rel} description must not contain "!": ${description}`,
            );

            const minLength = expandedPages.has(rel) ? 80 : 50;
            const maxLength = expandedPages.has(rel) ? 155 : 220;
            assert.ok(
                description.length >= minLength && description.length <= maxLength,
                `${rel} description length (${description.length}) must be between ${minLength} and ${maxLength}: "${description}"`,
            );
        }
    });

    it('marks transient transactional and error routes with noindex', () => {
        const requiredNoindex = [
            '404.astro',
            'design-system.astro',
            'launch-status/index.astro',
            'newsletter/confirm.astro',
            'payment/failure.astro',
            'screener/scan.astro',
        ];

        for (const rel of requiredNoindex) {
            const source = readFileSync(join(pagesDir, rel), 'utf8');
            const layoutAttrs = extractLayoutTag(source);
            assert.ok(layoutAttrs, `${rel} must render <Layout>`);
            assert.ok(
                /\bnoindex\b/.test(layoutAttrs!),
                `${rel} must pass noindex to <Layout>`,
            );
        }
    });

    it('uses plain declarative error metadata on 404.astro', () => {
        const source = readFileSync(join(pagesDir, '404.astro'), 'utf8');
        const layoutAttrs = extractLayoutTag(source)!;
        const title = extractLayoutProp(source, layoutAttrs, 'title');
        const description = extractLayoutProp(source, layoutAttrs, 'description');

        assert.strictEqual(title, 'Page Not Found | WhyKnot');
        assert.ok(description && description.length >= 80 && description.length <= 155);
        assert.strictEqual(/signal lost|coordinates|recalibrate/i.test(description!), false);
    });
});
