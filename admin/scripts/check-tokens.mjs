// Guards admin stylesheets against DESIGN.md Section 6 drift:
//   1. No :root redefinition of core brand tokens owned by tokens.css
//   2. No raw non-token border-radius literals outside tokens.css
//   3. No non-allowlisted var(--radius-full) / 999px pill usage outside tokens.css
//   4. No non-focus border widths above 1px outside tokens.css
//
// Self-contained inside admin/scripts/ so admin/tsconfig.json keeps rootDir: "."
// with zero cross-package source imports.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const OWNER = 'tokens.css';
const GUARDED = new Set([
    '--font-sans',
    '--font-mono',
    '--color-accent',
    '--color-bg',
    '--color-text',
    '--page-max-width',
]);

const PILL_ALLOWLIST = new Set([
    // Admin CTA button
    '.logout-btn',
    // Admin grouped count+Refresh pill unit guarded by admin/src/queue-r2.test.ts
    '.queue-result-group',
    '.queue-result-group .control-button',
    // Admin progress tracks
    '.interest-meter',
    '.interest-meter span',
]);

const ALLOWED_RADIUS_KEYWORDS = new Set([
    '0',
    '0px',
    '50%',
    'inherit',
    'initial',
    'unset',
    '/',
]);

const args = process.argv.slice(2);
const targetArgIdx = args.indexOf('--dir');
const SRC_DIR = targetArgIdx !== -1 && args[targetArgIdx + 1]
    ? args[targetArgIdx + 1]
    : fileURLToPath(new URL('../src/', import.meta.url));

function normalizeSelector(selector) {
    return selector.replace(/\s+/g, ' ').trim();
}

function extractRules(css) {
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [];
    let i = 0;

    while (i < clean.length) {
        const openIdx = clean.indexOf('{', i);
        if (openIdx === -1) break;

        let header = clean.slice(i, openIdx).trim();
        const lastSemi = header.lastIndexOf(';');
        if (lastSemi !== -1) header = header.slice(lastSemi + 1).trim();

        let depth = 1;
        let j = openIdx + 1;
        while (j < clean.length && depth > 0) {
            if (clean[j] === '{') depth += 1;
            else if (clean[j] === '}') depth -= 1;
            j += 1;
        }
        const body = clean.slice(openIdx + 1, j - 1);
        i = j;

        if (!header) continue;
        if (header.startsWith('@keyframes') || header.startsWith('@-webkit-keyframes')) continue;
        if (header.startsWith('@')) {
            rules.push(...extractRules(body));
            continue;
        }
        rules.push({ selector: normalizeSelector(header), body });
    }
    return rules;
}

function isPureTokenRadiusValue(rawValue) {
    const val = rawValue.replace(/!important\s*$/i, '').trim();
    if (!val) return true;

    const varRegex = /var\(\s*--[\w-]+(?:\s*,\s*([^)]+))?\s*\)/g;
    let match;
    while ((match = varRegex.exec(val)) !== null) {
        const fallback = match[1]?.trim();
        if (fallback && !ALLOWED_RADIUS_KEYWORDS.has(fallback) && !/^var\(\s*--[\w-]+\s*\)$/.test(fallback)) {
            return false;
        }
    }

    const stripped = val.replace(varRegex, ' ').trim();
    if (!stripped) return true;

    for (const token of stripped.split(/\s+/)) {
        if (!token) continue;
        if (ALLOWED_RADIUS_KEYWORDS.has(token.toLowerCase())) continue;
        return false;
    }
    return true;
}

function isFocusOnlySelector(selector) {
    const parts = selector.split(',').map(normalizeSelector).filter(Boolean);
    return parts.length > 0 && parts.every((part) => /:focus(?:-visible|-within)?\b/.test(part));
}

function auditCssText(file, css) {
    const violations = [];
    for (const { selector, body } of extractRules(css)) {
        const subSelectors = selector.split(',').map(normalizeSelector).filter(Boolean);

        for (const m of body.matchAll(/(?<![\w-])border(?:-(?:top|bottom)-(?:left|right))?-radius\s*:\s*([^;]+)/g)) {
            const fullDecl = m[0].trim();
            const value = m[1].trim();
            if (!isPureTokenRadiusValue(value)) {
                violations.push({ file, rule: 'raw-radius', selector, declaration: fullDecl });
            }
            if (/--radius-full\b|\b999(?:px|rem)\b/i.test(value)) {
                const disallowed = subSelectors.filter((s) => !PILL_ALLOWLIST.has(s));
                if (disallowed.length > 0) {
                    violations.push({ file, rule: 'non-cta-pill', selector: disallowed.join(', '), declaration: fullDecl });
                }
            }
        }

        if (!isFocusOnlySelector(selector)) {
            for (const m of body.matchAll(/(?<![\w-])border(?:-(?:top|right|bottom|left))?(?:-width)?\s*:\s*([^;]+)/g)) {
                const fullDecl = m[0].trim();
                const value = m[1].trim();
                for (const pm of value.matchAll(/(\d+(?:\.\d+)?)px\b/gi)) {
                    if (Number(pm[1]) > 1) {
                        violations.push({ file, rule: 'thick-border', selector, declaration: fullDecl });
                        break;
                    }
                }
            }
        }
    }
    return violations;
}

function collectAll(dir, exts) {
    const out = [];
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        const st = statSync(full);
        if (st.isDirectory()) out.push(...collectAll(full, exts));
        else if (exts.some((e) => name.endsWith(e))) out.push(full);
    }
    return out;
}

function cssChunks(dir) {
    const chunks = [];
    for (const file of collectAll(dir, ['.css', '.astro'])) {
        const raw = readFileSync(file, 'utf8');
        if (file.endsWith('.css')) {
            chunks.push({ file, text: raw });
        } else {
            const re = /<style[^>]*>([\s\S]*?)<\/style>/g;
            let m;
            while ((m = re.exec(raw)) !== null) chunks.push({ file, text: m[1] });
        }
    }
    return chunks;
}

function rootBlocks(css) {
    const blocks = [];
    const re = /:root(?:\[[^\]]*\])?\s*\{([^}]*)\}/g;
    let match;
    while ((match = re.exec(css)) !== null) blocks.push(match[1]);
    return blocks;
}

function reportSummary(title, hits) {
    if (hits.length === 0) {
        console.info(`admin-token-check: ${title}: none`);
        return;
    }
    console.error(`admin-token-check: ${title}: ${hits.length} violation(s)`);
    for (const h of hits.slice(0, 12)) {
        console.error(`  ${relative(process.cwd(), h.file)}  [${h.selector}]  ${h.declaration}`);
    }
    if (hits.length > 12) console.error(`  ... and ${hits.length - 12} more`);
}

let failures = 0;
const rawRadiusHits = [];
const nonCtaPillHits = [];
const thickBorderHits = [];

for (const { file, text } of cssChunks(SRC_DIR)) {
    const base = file.split('/').pop();
    if (base === OWNER) continue;

    const clean = text.replace(/\/\*[\s\S]*?\*\//g, '');
    for (const body of rootBlocks(clean)) {
        for (const token of GUARDED) {
            if (new RegExp(`${token.replace(/-/g, '\\-')}\\s*:`).test(body)) {
                console.error(`admin-token-guard: ${relative(process.cwd(), file)} redefines ${token} (owned by ${OWNER})`);
                failures += 1;
            }
        }
    }

    for (const v of auditCssText(file, text)) {
        if (v.rule === 'raw-radius') rawRadiusHits.push(v);
        else if (v.rule === 'non-cta-pill') nonCtaPillHits.push(v);
        else if (v.rule === 'thick-border') thickBorderHits.push(v);
    }
}

reportSummary('raw border-radius literals outside tokens.css', rawRadiusHits);
reportSummary('non-allowlisted --radius-full / pill usage outside tokens.css', nonCtaPillHits);
reportSummary('non-focus borders thicker than 1px outside tokens.css', thickBorderHits);

failures += rawRadiusHits.length + nonCtaPillHits.length + thickBorderHits.length;

if (failures > 0) {
    console.error(`\nadmin-token-guard: ${failures} style-guard violation(s).`);
    process.exit(1);
}
console.info('admin-token-guard: OK — admin stylesheets follow WhyKnot radius and hairline rules');
