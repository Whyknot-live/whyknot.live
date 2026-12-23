import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stripAstroComments } from '../src/lib/guard-helpers';

function astroFiles(directory: string): string[] {
    return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
        const path = join(directory, entry.name);
        if (entry.name.startsWith('.')) return [];
        return entry.isDirectory() ? astroFiles(path) : path.endsWith('.astro') ? [path] : [];
    });
}

function hasClosedScripts(source: string): boolean {
    const clean = stripAstroComments(source);
    const template = clean.replace(/^---[\s\S]*?^---/m, '');
    const openings = (template.match(/<script\b[^>]*>/g) ?? []).filter((tag) => !tag.endsWith('/>'));
    return openings.length === (template.match(/<\/script\s*>/g) ?? []).length;
}

describe('Astro client-script boundaries', () => {
    it('negative control: rejects a missing script terminator and ignores commented scripts', () => {
        assert.strictEqual(hasClosedScripts('<div>Claim</div><script>const step = 1;'), false);
        assert.strictEqual(hasClosedScripts('<div>Claim</div><script>const step = 1;</script>'), true);
        assert.strictEqual(hasClosedScripts('<!-- <script>unclosed --><div>ok</div>'), true);
    });

    for (const path of astroFiles(new URL('../src', import.meta.url).pathname)) {
        it(`${path.split('/src/')[1]} closes every client script`, () => {
            assert.strictEqual(hasClosedScripts(readFileSync(path, 'utf8')), true);
        });
    }
});
