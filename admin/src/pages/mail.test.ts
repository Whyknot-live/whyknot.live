import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('./mail.astro', import.meta.url), 'utf8');
const start = page.indexOf('    async function openMessage(');
const end = page.indexOf('    async function loadList(', start);
const openMessage = page.slice(start, end);

test('ignores stale successful and failed message reads', () => {
    assert.ok(start >= 0 && end > start);
    assert.match(
        openMessage,
        /const data = await response\.json\(\);\s+if \(id !== selectedId\) return;\s+if \(!data\.ok\)/,
    );
    assert.match(
        openMessage,
        /\} catch \{\s+if \(id !== selectedId\) return;\s+showNotice\('That message could not be opened/,
    );
});
