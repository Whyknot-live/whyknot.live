// Verifies every static href in the global footer of src/layouts/Layout.astro.
// Checks against src/pages/ routes (always) and dist/ built routes (when dist/ exists).
// Fails on missing routes, routes redirecting to '/', bare '#...' fragments, or duplicate nav links.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = fileURLToPath(new URL('../', import.meta.url));
const LAYOUT_PATH = join(ROOT_DIR, 'src/layouts/Layout.astro');
const PAGES_DIR = join(ROOT_DIR, 'src/pages');
const DIST_DIR = join(ROOT_DIR, 'dist');

const layoutSource = readFileSync(LAYOUT_PATH, 'utf8');
const footerMatch = layoutSource.match(/<footer\b[^>]*>([\s\S]*?)<\/footer>/);
if (!footerMatch) {
    console.error('footer-links: could not locate <footer> block in src/layouts/Layout.astro');
    process.exit(1);
}

const footerHtml = footerMatch[1];
const footerLinksSectionMatch = footerHtml.match(/<div class="footer-links">([\s\S]*?)<!-- Footer Bottom -->/);
const footerLinksHtml = footerLinksSectionMatch ? footerLinksSectionMatch[1] : footerHtml;

function extractHrefs(html) {
    const hrefs = [];
    const re = /<a\b[^>]*\bhref="([^"]+)"/g;
    let m;
    while ((m = re.exec(html)) !== null) {
        hrefs.push(m[1]);
    }
    return hrefs;
}

const allFooterHrefs = extractHrefs(footerHtml);
const navColumnHrefs = extractHrefs(footerLinksHtml);

const failures = [];

// 1. Check for duplicate hrefs inside footer navigation columns.
const seenNav = new Set();
for (const href of navColumnHrefs) {
    if (seenNav.has(href)) {
        failures.push(`duplicate footer navigation link: ${href}`);
    }
    seenNav.add(href);
}

// 2. Resolve each href in the footer.
function findSourceRouteFile(pathname) {
    const clean = pathname.replace(/^\/+|\/+$/g, '');
    if (!clean) {
        const indexFile = join(PAGES_DIR, 'index.astro');
        return existsSync(indexFile) ? indexFile : null;
    }
    const candidates = [
        join(PAGES_DIR, `${clean}.astro`),
        join(PAGES_DIR, clean, 'index.astro'),
        join(PAGES_DIR, `${clean}.ts`),
        join(PAGES_DIR, `${clean}.js`),
        join(PAGES_DIR, `${clean}.mjs`),
        join(PAGES_DIR, clean, 'index.ts'),
    ];
    for (const file of candidates) {
        if (existsSync(file) && statSync(file).isFile()) return file;
    }
    return null;
}

function findBuiltRouteFile(pathname) {
    const clean = pathname.replace(/^\/+|\/+$/g, '');
    if (!clean) {
        const indexFile = join(DIST_DIR, 'index.html');
        return existsSync(indexFile) ? indexFile : null;
    }
    const candidates = [
        join(DIST_DIR, clean),
        join(DIST_DIR, `${clean}.html`),
        join(DIST_DIR, clean, 'index.html'),
    ];
    for (const file of candidates) {
        if (existsSync(file) && statSync(file).isFile()) return file;
    }
    return null;
}

const hasDist = existsSync(DIST_DIR);
let internalChecked = 0;

for (const href of allFooterHrefs) {
    if (href.startsWith('https://') || href.startsWith('http://')) continue;
    if (href.startsWith('mailto:')) {
        if (!/^mailto:[^@\s]+@[^@\s]+\.[^@\s]+$/.test(href)) {
            failures.push(`invalid mailto href: ${href}`);
        }
        continue;
    }
    if (href.startsWith('#')) {
        failures.push(`bare fragment href "${href}" fails on non-home routes; prefix with "/${href}"`);
        continue;
    }
    if (!href.startsWith('/')) {
        failures.push(`unexpected relative href in footer: ${href}`);
        continue;
    }

    internalChecked += 1;
    const pathname = href.split(/[?#]/)[0] || '/';
    const sourceFile = findSourceRouteFile(pathname);
    if (!sourceFile) {
        failures.push(`missing route in src/pages for footer href "${href}"`);
        continue;
    }

    const sourceText = readFileSync(sourceFile, 'utf8');
    if (/Astro\.redirect\(\s*['"]\/['"]/.test(sourceText)) {
        failures.push(`footer href "${href}" redirects back to "/" (${sourceFile})`);
    }

    if (hasDist) {
        const distFile = findBuiltRouteFile(pathname);
        if (!distFile) {
            failures.push(`missing built route in dist/ for footer href "${href}"`);
        } else if (distFile.endsWith('.html')) {
            const builtHtml = readFileSync(distFile, 'utf8');
            if (/http-equiv=["']refresh["'][^>]*url=\/["']/i.test(builtHtml)) {
                failures.push(`built route for footer href "${href}" meta-refreshes to "/" (${distFile})`);
            }
        }
    }
}

if (failures.length > 0) {
    for (const msg of failures) {
        console.error(`footer-links: ${msg}`);
    }
    process.exit(1);
}

console.info(
    `footer-links: OK — verified ${internalChecked} internal footer route(s)` +
        (hasDist ? ' against src/pages and dist/' : ' against src/pages'),
);
