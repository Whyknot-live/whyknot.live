/**
 * Guards the `[hidden]` attribute site-wide (F15, 2026-12-11).
 *
 * One global rule in global.css — `[hidden] { display: none !important; }`
 * (reconciled 2026-12-11: the vm1 branch's !important form replaces this
 * branch's earlier triple-attribute (0,3,0) form, which itself replaced a
 * doubled form that tied scoped rules on order) — is the only thing allowed
 * to keep a hidden element hidden. !important beats every non-!important
 * display at any specificity or load order (Astro scoping appends
 * `[data-astro-cid-…]`, so no specificity race is safe); the companion guard
 * in hidden-display.test.ts proves no non-none !important display exists to
 * contest it.
 * Before it, five components
 * hand-copied `.cls[hidden] { display: none; }` and the stats grid had no
 * copy at all, so its `hidden` attribute never hid anything (F14): any
 * author `display` rule beat the UA's `[hidden]` rule.
 *
 * This reads the ordered stylesheets (global.css imports expanded, then each
 * file's own <style> block last, comments stripped) and, for every element
 * in src/pages/** and src/components/** that statically carries both
 * `hidden` and a class, computes the cascade winner among display rules.
 * The winner must be `none`.
 *
 * Selector model (source-level approximation, documented rather than silent):
 * simple compounds — `[hidden]`, `[hidden][hidden]`, `.cls`, `.cls[hidden]`,
 * compound `.a.b`, `.a.b[hidden]`, `tag.cls`, bare `tag`, `#id` — match
 * directly. A combinator selector whose rightmost compound bears classes
 * subset of the element's classes (e.g. `.form-group .btn`) also matches,
 * with specificity summed over all compounds (conservative over-approx: the
 * ancestor may not actually wrap this element). Combinator selectors whose
 * rightmost compound is a bare tag or pseudo-class only (`.tool-cta p`,
 * `:root`, `.breadcrumbs > :not(…)`) cannot be shown from source to target
 * a specific element and are excluded — they are enumerated in the receipt,
 * not ignored silently. Pseudo-classes or non-`[hidden]` attributes on a
 * class-bearing rightmost compound are reported as potentials for manual
 * review. Winner is highest specificity, ties to later order, `!important`
 * above all. Astro scoping is modelled: every rule parsed from a `.astro`
 * `<style>` block gets +1 attribute specificity (b+1), as built
 * `.cls[data-astro-cid-…]`; computed-style captures are the backstop for
 * the real cascade.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';

const SRC = fileURLToPath(new URL('../', import.meta.url));
const STYLES = join(SRC, 'styles');

/** Comments stripped with newlines preserved, so file:line stays truthful. */
const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));

interface CssRule {
    selectors: string[];
    display: string;
    important: boolean;
    /** From a `.astro` <style> block: built scoped `.cls[data-astro-cid-…]` adds +1 to b. */
    scoped: boolean;
    origin: string;
    order: number;
}

interface ElementRef {
    file: string;
    tag: string;
    classes: string[];
    id: string | null;
}

/** Display rules in order, including rules nested in @media (conservative: treated as applying). */
function parseDisplayRules(cssText: string, origin: string, startOrder: number, scoped = false): CssRule[] {
    const rules: CssRule[] = [];
    let order = startOrder;
    for (const match of cssText.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const body = match[2];
        const decls = [...body.matchAll(/display\s*:\s*([^;]+)/g)];
        if (decls.length === 0) continue;
        const rawValue = decls[decls.length - 1][1].trim();
        const important = /!important\s*$/.test(rawValue);
        const display = rawValue.replace(/!important\s*$/, '').trim();
        // Selector text may carry a preceding at-rule statement (@import …;); keep the last segment.
        const selectorText = match[1].split(';').pop() ?? '';
        const selectors = selectorText
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        if (selectors.length === 0) continue;
        rules.push({ selectors, display, important, scoped, origin, order: order++ });
    }
    return rules;
}

/** Expanded ordered sheets: @imports first (recursively, in order), then the file's own rules. */
function expandSheets(file: string, seen: Set<string>, out: { origin: string; text: string }[]): void {
    if (seen.has(file)) return;
    seen.add(file);
    const text = stripComments(readFileSync(file, 'utf8'));
    for (const match of text.matchAll(/@import\s+['"]([^'"]+)['"]\s*;/g)) {
        expandSheets(join(dirname(file), match[1]), seen, out);
    }
    const own = text.replace(/@import\s+['"][^'"]+['"]\s*;/g, '');
    out.push({ origin: relative(STYLES, file), text: own });
}

function globalSheetRules(): CssRule[] {
    const sheets: { origin: string; text: string }[] = [];
    expandSheets(join(STYLES, 'global.css'), new Set(), sheets);
    const rules: CssRule[] = [];
    let order = 0;
    for (const sheet of sheets) {
        const parsed = parseDisplayRules(sheet.text, sheet.origin, order);
        rules.push(...parsed);
        order += parsed.length;
    }
    return rules;
}

/** (a,b,c) specificity of one compound, or null when it carries pseudo-classes/elements. */
function compoundSpecificity(compound: string): [number, number, number] | null {
    if (compound.includes(':')) return null;
    const ids = (compound.match(/#[\w-]+/g) ?? []).length;
    const classes = (compound.match(/\.[\w-]+/g) ?? []).length;
    const attrs = (compound.match(/\[[^\]]+\]/g) ?? []).length;
    const rest = compound
        .replace(/#[\w-]+/g, '')
        .replace(/\.[\w-]+/g, '')
        .replace(/\[[^\]]+\]/g, '')
        .trim();
    const elements = rest && rest !== '*' ? 1 : 0;
    return [ids, classes + attrs, elements];
}

/** Summed specificity over all compounds of a selector, or null when any compound is unmodelled. */
function specificityOf(selector: string, scoped = false): [number, number, number] | null {
    const parts = selector
        .trim()
        .split(/[\s>+~]+/)
        .filter(Boolean);
    const total: [number, number, number] = [0, 0, 0];
    for (const part of parts) {
        const spec = compoundSpecificity(part);
        if (spec === null) return null;
        total[0] += spec[0];
        total[1] += spec[1];
        total[2] += spec[2];
    }
    // Astro scoping appends [data-astro-cid-…] in the built cascade: +1 to b.
    if (scoped) total[1] += 1;
    return total;
}

type MatchKind = 'match' | 'no' | 'potential';

function compoundParts(compound: string): {
    tag: string | null;
    classes: string[];
    id: string | null;
    unsupported: boolean;
} {
    const classes = [...compound.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
    const id = compound.match(/#([\w-]+)/)?.[1] ?? null;
    const attrs = [...compound.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1].trim());
    const unsupportedAttrs = attrs.some((a) => a !== 'hidden');
    const tagMatch = compound.match(/^[a-zA-Z][\w-]*/);
    return { tag: tagMatch ? tagMatch[0] : null, classes, id, unsupported: unsupportedAttrs || /:/.test(compound) };
}

function matchKind(selector: string, el: ElementRef): MatchKind {
    const parts = selector
        .trim()
        .split(/[\s>+~]+/)
        .filter(Boolean);
    const rightmost = parts[parts.length - 1] ?? '';
    const { tag, classes, id, unsupported } = compoundParts(rightmost);
    const classesSubset = classes.every((c) => el.classes.includes(c));
    const tagOk = tag === null || tag === el.tag;
    if (classes.length === 0) {
        // Bare-tag / [hidden]-only / pseudo-only rightmost compound. Only a
        // simple single compound is modelled (bare tag, [hidden] forms);
        // combinator or pseudo forms cannot be shown to target this element
        // from source (enumerated in the receipt, excluded here).
        if (parts.length > 1 || unsupported) return 'no';
        if (!tagOk) return 'no';
        if (id !== null && id !== el.id) return 'no';
        return 'match';
    }
    // Class-bearing rightmost compound: specifically targets elements with
    // these classes. Pseudo-classes or non-[hidden] attributes on it are
    // state/condition forms we do not model — reported as potentials.
    if (!classesSubset || !tagOk) return 'no';
    if (id !== null && id !== el.id) return 'no';
    if (unsupported) return 'potential';
    return 'match';
}

interface Winner {
    display: string | null;
    selector: string | null;
    origin: string | null;
    potentials: string[];
}

function winnerDisplay(rules: CssRule[], el: ElementRef): Winner {
    let best: { rule: CssRule; selector: string; spec: [number, number, number] } | null = null;
    const potentials = new Set<string>();
    for (const rule of rules) {
        for (const selector of rule.selectors) {
            const kind = matchKind(selector, el);
            if (kind === 'potential') {
                potentials.add(`${selector} (${rule.origin})`);
                continue;
            }
            if (kind !== 'match') continue;
            const spec = specificityOf(selector, rule.scoped) ?? [0, 0, 0];
            if (best === null) {
                best = { rule, selector, spec };
                continue;
            }
            const imp = Number(rule.important) - Number(best.rule.important);
            const specCmp = spec[0] - best.spec[0] || spec[1] - best.spec[1] || spec[2] - best.spec[2];
            const ordCmp = rule.order - best.rule.order;
            if (imp > 0 || (imp === 0 && (specCmp > 0 || (specCmp === 0 && ordCmp > 0)))) {
                best = { rule, selector, spec };
            }
        }
    }
    return {
        display: best ? best.rule.display : null,
        selector: best?.selector ?? null,
        origin: best?.rule.origin ?? null,
        potentials: [...potentials],
    };
}

function astroFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) out.push(...astroFiles(full));
        else if (entry.endsWith('.astro')) out.push(full);
    }
    return out.sort();
}

/** Static hidden+class elements: tag carries `hidden` (bare, `=`, or `{…}`) and a class with literal tokens. */
function hiddenClassElements(file: string): ElementRef[] {
    const text = readFileSync(file, 'utf8');
    const rel = relative(SRC, file);
    const out: ElementRef[] = [];
    for (const match of text.matchAll(/<([a-zA-Z][\w-]*)\b[^>]*>/g)) {
        const tagText = match[0];
        if (!/(?:^|\s)hidden(?:\s|=|\{|>|$)/.test(tagText)) continue;
        const classes = new Set<string>();
        for (const m of tagText.matchAll(/\bclass(?:\s*:\s*list)?\s*=\s*"([^"]*)"/g)) {
            for (const token of m[1].split(/\s+/).filter(Boolean)) classes.add(token);
        }
        for (const m of tagText.matchAll(/\bclass(?:\s*:\s*list)?\s*=\{([^}]*)\}/g)) {
            for (const q of m[1].matchAll(/['"]([^'"]+)['"]/g)) {
                for (const token of q[1].split(/\s+/).filter(Boolean)) classes.add(token);
            }
        }
        if (classes.size === 0) continue;
        const id = tagText.match(/\bid\s*=\s*"([^"]*)"/)?.[1] ?? null;
        out.push({ file: rel, tag: match[1], classes: [...classes], id });
    }
    return out;
}

/** The file's own <style> contents, appended after the global sheets for that file's elements. */
function pageStyleRules(file: string, startOrder: number): CssRule[] {
    const text = stripComments(readFileSync(file, 'utf8'));
    const rules: CssRule[] = [];
    let order = startOrder;
    for (const match of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
        const parsed = parseDisplayRules(match[1], `${relative(SRC, file)} <style>`, order, true);
        rules.push(...parsed);
        order += parsed.length;
    }
    return rules;
}

const PAGES_AND_COMPONENTS = [...astroFiles(join(SRC, 'pages')), ...astroFiles(join(SRC, 'components'))];

describe('the global [hidden] rule', () => {
    it('exists exactly once in global.css as a bare [hidden] display:none !important rule', () => {
        const ownText = stripComments(readFileSync(join(STYLES, 'global.css'), 'utf8')).replace(
            /@import\s+['"][^'"]+['"]\s*;/g,
            '',
        );
        const own = parseDisplayRules(ownText, 'global.css', 0);
        const globals = own.filter(
            (r) => r.display === 'none' && r.important && r.selectors.some((s) => s.replace(/\s+/g, '') === '[hidden]'),
        );
        assert.strictEqual(globals.length, 1, 'global.css must own exactly one [hidden]{display:none !important} rule');
    });

    it('has no .cls[hidden] local copies left in components css', () => {
        const offenders: string[] = [];
        for (const entry of readdirSync(join(STYLES, 'components'))) {
            if (!entry.endsWith('.css')) continue;
            const text = stripComments(readFileSync(join(STYLES, 'components', entry), 'utf8'));
            for (const rule of parseDisplayRules(text, `components/${entry}`, 0)) {
                for (const selector of rule.selectors) {
                    if (/^\.[\w-]+(\.[\w-]+)*\[hidden\]$/.test(selector.trim())) {
                        offenders.push(`${selector.trim()} (${entry})`);
                    }
                }
            }
        }
        assert.deepStrictEqual(
            offenders,
            [],
            'locals retired: no .cls[hidden] display rules may remain in components css',
        );
    });
});

describe('every statically hidden+class element computes to display:none', () => {
    it('sweeps the known surfaces (stats grid, boost note, modal root)', () => {
        const all = PAGES_AND_COMPONENTS.flatMap(hiddenClassElements);
        const has = (suffix: string, cls: string) =>
            all.some((el) => el.file.endsWith(suffix) && el.classes.includes(cls));
        assert.ok(has('pages/stats.astro', 'stats-grid'), 'sweep must find the F14 stats grid');
        assert.ok(has('components/BoostButton.astro', 'boost-note'), 'sweep must find the boost note');
        assert.ok(has('components/Modal.astro', 'wk-modal-root'), 'sweep must find the modal root');
    });

    it('gives every hidden+class element a winning display of none, with no unmodelled potential rules', () => {
        const globals = globalSheetRules();
        const violations: string[] = [];
        const inventory: string[] = [];
        for (const file of PAGES_AND_COMPONENTS) {
            const elements = hiddenClassElements(file);
            if (elements.length === 0) continue;
            const rules = [...globals, ...pageStyleRules(file, globals.length + 1000)];
            for (const el of elements) {
                const winner = winnerDisplay(rules, el);
                const label = `${el.file} <${el.tag}> .${el.classes.join('.')}`;
                inventory.push(
                    `${label} -> ${winner.display ?? '(none matched)'} via ${winner.selector ?? '-'} (${winner.origin ?? '-'})`,
                );
                if (winner.display !== 'none') {
                    violations.push(
                        `${label}: winner display=${winner.display ?? 'null'} via ${winner.selector} (${winner.origin})`,
                    );
                }
                for (const potential of winner.potentials) {
                    violations.push(
                        `${label}: unmodelled potential display rule ${potential} — review manually, do not approximate silently`,
                    );
                }
            }
        }
        assert.deepStrictEqual(
            violations,
            [],
            `hidden+class sweep violations:\n${violations.join('\n')}\ninventory:\n${inventory.join('\n')}`,
        );
    });
});

describe('fixture controls through the same winner computation', () => {
    const el = (classes: string[]): ElementRef => ({ file: 'fixture.astro', tag: 'div', classes, id: null });

    it('(i) the !important global beats a scoped single-class grid rule (0,2,0)', () => {
        const rules = [
            ...parseDisplayRules('[hidden]{display:none !important}', 'fixture-global', 0),
            ...parseDisplayRules('.stats-grid{display:grid}', 'fixture-scoped', 10, true),
        ];
        assert.strictEqual(winnerDisplay(rules, el(['stats-grid'])).display, 'none');
    });

    it('(ii) the !important global also beats a scoped two-class rule (0,3,0) — no specificity race remains', () => {
        const rules = [
            ...parseDisplayRules('[hidden]{display:none !important}', 'fixture-global', 0),
            ...parseDisplayRules('.a.b{display:grid}', 'fixture-scoped', 10, true),
        ];
        assert.strictEqual(winnerDisplay(rules, el(['a', 'b'])).display, 'none');
    });

    it('(iii) with no global rule, the single-class grid rule wins (the F14 defect)', () => {
        const rules = parseDisplayRules('.stats-grid{display:grid}', 'fixture', 0);
        assert.strictEqual(winnerDisplay(rules, el(['stats-grid'])).display, 'grid');
    });

    it('(iv) a plain single [hidden] (no !important) loses to a later single-class rule — why importance is load-bearing', () => {
        const rules = parseDisplayRules('[hidden]{display:none} .stats-grid{display:grid}', 'fixture', 0);
        assert.strictEqual(winnerDisplay(rules, el(['stats-grid'])).display, 'grid');
    });
});
