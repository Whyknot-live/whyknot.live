// Strict 4px/8pt spacing grid guard for admin stylesheets and Astro <style> blocks.
// Flags raw `px` or `rem` literals in padding/margin/gap declarations that fall
// off the 4px grid outside tokens.css. Allows `0`, `auto`, `var(--space-*)`,
// and typographic/relative units (`em`, `ch`, `%`, viewport units).

export interface SpacingViolation {
    file: string;
    line: number;
    property: string;
    value: string;
    offending: string[];
}

const SPACING_DECL_RE =
    /(?<![\w-])((?:padding|margin)(?:-(?:top|right|bottom|left|inline|block|inline-start|inline-end|block-start|block-end))?|(?:row-|column-)?gap)\s*:\s*([^;{}]+)/g;

const RAW_LENGTH_RE = /(-?\d*\.?\d+)(px|rem)(?![\w-])/g;

function stripCommentsPreservingLines(css: string): string {
    return css.replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '));
}

function isOnFourPxGrid(px: number): boolean {
    if (px === 0) return true;
    const rem = Math.abs(px % 4);
    return rem < 1e-6 || Math.abs(rem - 4) < 1e-6;
}

export function findOffGridSpacing(
    file: string,
    cssText: string,
    options?: {
        baseLine?: number;
        ownerFile?: string;
    },
): SpacingViolation[] {
    const ownerFile = options?.ownerFile ?? 'tokens.css';
    const baseLine = options?.baseLine ?? 1;
    const fileBase = file.split('/').pop() ?? file;
    if (fileBase === ownerFile) return [];

    const css = stripCommentsPreservingLines(cssText);
    const violations: SpacingViolation[] = [];

    SPACING_DECL_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = SPACING_DECL_RE.exec(css)) !== null) {
        const property = match[1];
        const rawValue = match[2].trim();

        const withoutVarNames = rawValue.replace(/var\(\s*--[\w-]+\s*,?/g, '');
        const offending: string[] = [];
        RAW_LENGTH_RE.lastIndex = 0;
        let unitMatch: RegExpExecArray | null;
        while ((unitMatch = RAW_LENGTH_RE.exec(withoutVarNames)) !== null) {
            const num = Number.parseFloat(unitMatch[1]);
            const unit = unitMatch[2];
            const px = unit === 'rem' ? num * 16 : num;
            if (!isOnFourPxGrid(px)) {
                offending.push(unitMatch[0]);
            }
        }

        if (offending.length > 0) {
            const line = baseLine + css.slice(0, match.index).split('\n').length - 1;
            violations.push({
                file,
                line,
                property,
                value: rawValue,
                offending,
            });
        }
    }

    return violations;
}

export function extractAstroStyleChunks(
    astroSource: string,
): Array<{ text: string; baseLine: number }> {
    const chunks: Array<{ text: string; baseLine: number }> = [];
    const re = /<style[^>]*>([\s\S]*?)<\/style>/g;
    let match: RegExpExecArray | null;
    while ((match = re.exec(astroSource)) !== null) {
        const baseLine = astroSource.slice(0, match.index).split('\n').length;
        chunks.push({ text: match[1], baseLine });
    }
    return chunks;
}
