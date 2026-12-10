import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function astroFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);
        if (entry.name.startsWith('.')) return [];
        return entry.isDirectory() ? astroFiles(path) : path.endsWith('.astro') ? [path] : [];
    });
}

function hasClosedScripts(source: string): boolean {
    const template = source.replace(/^---[\s\S]*?^---/m, '').replace(/<!--[\s\S]*?-->/g, '');
    const openings = (template.match(/<script\b[^>]*>/g) ?? []).filter((tag) => !tag.endsWith('/>'));
    return openings.length
        === (template.match(/<\/script\s*>/g) ?? []).length;
}

describe('Astro client-script boundaries', () => {
    test('rejects a missing script terminator', () => {
        expect(hasClosedScripts('<div>Claim</div><script>const step = 1;')).toBe(false);
        expect(hasClosedScripts('<div>Claim</div><script>const step = 1;</script>')).toBe(true);
    });

    for (const path of astroFiles(new URL('../src', import.meta.url).pathname)) {
        test(`${path.split('/src/')[1]} closes every client script`, () => {
            expect(hasClosedScripts(readFileSync(path, 'utf8'))).toBe(true);
        });
    }
});
