import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { extractBlock, readSource } from './guard-helpers';
import { generateScanId } from '../utils/screener';

describe('screener utilities', () => {
    // M2 (T-080 review): a report link is public-by-link and now permanent, so the
    // id minted for a NEW scan must carry at least 128 bits from a CSPRNG. Old
    // 12-char ids already stored must still resolve on GET (back-compat read);
    // nothing here may validate the id format on the read path.
    it('generates unique scan IDs with prefix scan_ and 128-bit CSPRNG suffix', () => {
        const id1 = generateScanId();
        const id2 = generateScanId();
        assert.ok(id1.startsWith('scan_'));
        assert.ok(id2.startsWith('scan_'));
        assert.notStrictEqual(id1, id2);
        assert.strictEqual(id1.length, 5 + 32, 'scan_ + 32 hex chars (16 bytes = 128 bits)');
        assert.match(id1, /^scan_[0-9a-f]{32}$/);
        assert.match(id2, /^scan_[0-9a-f]{32}$/);
    });

    it('never mints colliding ids across a run', () => {
        const seen = new Set<string>();
        for (let i = 0; i < 200; i++) seen.add(generateScanId());
        assert.strictEqual(seen.size, 200);
    });

    const usesCsprngScanId = (source: string): boolean => {
        const region = extractBlock(source, 'export function generateScanId');
        if (!region) return false;
        return region.includes('randomBytes') && !region.includes('Math.random');
    };

    it('mints ids from node:crypto randomBytes, never Math.random', () => {
        const source = readSource(import.meta.url, '../utils/screener.ts');
        assert.strictEqual(usesCsprngScanId(source), true, 'generateScanId must use randomBytes and never Math.random');
    });

    it('negative control: Math.random or commented-out randomBytes fails the CSPRNG guard', () => {
        assert.strictEqual(
            usesCsprngScanId('export function generateScanId() { return "scan_" + Math.random().toString(16) }'),
            false,
        );
        assert.strictEqual(
            usesCsprngScanId('export function generateScanId() { /* randomBytes */ return "scan_fixed" }'),
            false,
        );
    });
});
