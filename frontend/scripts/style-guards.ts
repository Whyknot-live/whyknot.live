// Shared CSS geometry guards enforcing DESIGN.md Section 6:
//   1. No raw non-token border-radius literals outside tokens.css
//      (0, 0px, 50%, inherit, initial, unset, and pure var(--*) tokens are allowed).
//   2. No var(--radius-full) / 999px / 999rem outside the explicit allowlist
//      (CTA buttons, switches, circular dots/avatars, and progress tracks).
//   3. No non-focus border declarations thicker than 1px outside tokens.css
//      (outline focus rings and :focus/:focus-visible/:focus-within rules are exempt).

export interface CssRule {
    selector: string;
    body: string;
}

export interface StyleViolation {
    file: string;
    rule: 'raw-radius' | 'non-cta-pill' | 'thick-border';
    selector: string;
    declaration: string;
}

export const PILL_ALLOWLIST = new Set<string>([
    // CTA buttons outside tokens.css (plus .boost-button's celebration ring)
    '.prism-secondary',
    '.boost-button',
    '.maker-launch-row .boost-button',
    '.boost-ring',
    '.screener-btn',
    '.error-state .error-state-retry',
    '.board-stats-notice .board-stats-retry',
    '.logout-btn',
    // Admin grouped count+Refresh pill unit guarded by admin/src/queue-r2.test.ts
    '.queue-result-group',
    '.queue-result-group .control-button',
    // Circular dots, avatars, switches, and progress tracks
    '.maker-launch-row .boost-chip',
    '.boost-sparks i',
    '.feature-icon',
    '.team-avatar',
    '.score-bar .score-bar-track',
    '.pref-slider',
    '.dist-bar-track',
    '.wk-radio-pip',
    '.pulse-dot',
    '.scan-step-dot',
    '.report-bar-track',
    '.report-bar-fill',
    '.wk-switch',
    '.wk-switch-track',
    '.tool-count::before',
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

// Active-tab indicator guarded by frontend/src/lib/launch-board-tab-marker.test.ts (WCAG 1.4.1).
export const THICK_BORDER_ALLOWLIST = new Set<string>(['.tab']);

function normalizeSelector(selector: string): string {
    return selector.replace(/\s+/g, ' ').trim();
}

export function extractRules(css: string): CssRule[] {
    const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules: CssRule[] = [];
    let i = 0;

    while (i < clean.length) {
        const openIdx = clean.indexOf('{', i);
        if (openIdx === -1) break;

        let header = clean.slice(i, openIdx).trim();
        // Strip leading standalone at-rules like @import ...; or @charset ...;
        const lastSemi = header.lastIndexOf(';');
        if (lastSemi !== -1) {
            header = header.slice(lastSemi + 1).trim();
        }

        // Find matching closing brace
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
        if (header.startsWith('@keyframes') || header.startsWith('@-webkit-keyframes')) {
            continue;
        }
        if (header.startsWith('@')) {
            // Recurse into @media, @supports, @layer, @container, etc.
            rules.push(...extractRules(body));
            continue;
        }
        rules.push({ selector: normalizeSelector(header), body });
    }

    return rules;
}

function isPureTokenRadiusValue(rawValue: string): boolean {
    const val = rawValue.replace(/!important\s*$/i, '').trim();
    if (!val) return true;

    // Extract var(...) calls and check whether any var() carries a raw numeric fallback.
    const varRegex = /var\(\s*--[\w-]+(?:\s*,\s*([^)]+))?\s*\)/g;
    let match: RegExpExecArray | null;
    while ((match = varRegex.exec(val)) !== null) {
        const fallback = match[1]?.trim();
        if (fallback && !ALLOWED_RADIUS_KEYWORDS.has(fallback) && !/^var\(\s*--[\w-]+\s*\)$/.test(fallback)) {
            return false;
        }
    }

    // Remove valid var(...) expressions and inspect remaining whitespace-separated tokens.
    const stripped = val.replace(varRegex, ' ').trim();
    if (!stripped) return true;

    for (const token of stripped.split(/\s+/)) {
        if (!token) continue;
        if (ALLOWED_RADIUS_KEYWORDS.has(token.toLowerCase())) continue;
        return false;
    }
    return true;
}

function isFocusOnlySelector(selector: string): boolean {
    const parts = selector.split(',').map(normalizeSelector).filter(Boolean);
    return parts.length > 0 && parts.every((part) => /:focus(?:-visible|-within)?\b/.test(part));
}

export function auditCssText(
    file: string,
    css: string,
    pillAllowlist: ReadonlySet<string> = PILL_ALLOWLIST,
): StyleViolation[] {
    const violations: StyleViolation[] = [];
    const rules = extractRules(css);

    for (const { selector, body } of rules) {
        const subSelectors = selector.split(',').map(normalizeSelector).filter(Boolean);

        // 1 & 2. border-radius checks
        for (const m of body.matchAll(/(?<![\w-])border(?:-(?:top|bottom)-(?:left|right))?-radius\s*:\s*([^;]+)/g)) {
            const fullDecl = m[0].trim();
            const value = m[1].trim();

            if (!isPureTokenRadiusValue(value)) {
                violations.push({
                    file,
                    rule: 'raw-radius',
                    selector,
                    declaration: fullDecl,
                });
            }

            if (/--radius-full\b|\b999(?:px|rem)\b/i.test(value)) {
                const disallowed = subSelectors.filter((s) => !pillAllowlist.has(s));
                if (disallowed.length > 0) {
                    violations.push({
                        file,
                        rule: 'non-cta-pill',
                        selector: disallowed.join(', '),
                        declaration: fullDecl,
                    });
                }
            }
        }

        // 3. Non-focus borders above 1px
        if (!isFocusOnlySelector(selector)) {
            const disallowedForThickBorder = subSelectors.filter((s) => !THICK_BORDER_ALLOWLIST.has(s));
            if (disallowedForThickBorder.length === 0) continue;
            for (const m of body.matchAll(/(?<![\w-])border(?:-(?:top|right|bottom|left))?(?:-width)?\s*:\s*([^;]+)/g)) {
                const fullDecl = m[0].trim();
                const value = m[1].trim();
                let isThick = false;

                for (const pm of value.matchAll(/(\d+(?:\.\d+)?)px\b/gi)) {
                    if (Number(pm[1]) > 1) {
                        isThick = true;
                        break;
                    }
                }
                if (isThick) {
                    violations.push({
                        file,
                        rule: 'thick-border',
                        selector,
                        declaration: fullDecl,
                    });
                }
            }
        }
    }

    return violations;
}
