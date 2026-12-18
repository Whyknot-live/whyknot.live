import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./check-tokens.mjs', import.meta.url));
const BUN = process.execPath;

function runGuardOnFixture(css: string): { status: number; output: string } {
    const dir = mkdtempSync(join(tmpdir(), 'admin-token-guard-'));
    try {
        writeFileSync(join(dir, 'fixture.css'), css, 'utf8');
        try {
            const stdout = execFileSync(BUN, [SCRIPT, '--dir', dir], {
                encoding: 'utf8',
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            return { status: 0, output: stdout };
        } catch (err) {
            const failed = err as { status?: number; stdout?: string; stderr?: string };
            return {
                status: failed.status ?? 1,
                output: `${failed.stdout ?? ''}\n${failed.stderr ?? ''}`,
            };
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

describe('admin check-tokens.mjs negative controls', () => {
    it('passes on valid token radii, 50% circles, 1px borders, and outline focus rings', () => {
        const res = runGuardOnFixture(`
            .panel { border: 1px solid var(--color-border); border-radius: var(--radius-lg); }
            .avatar { border-radius: 50%; }
            .logout-btn { border-radius: var(--radius-full); }
            .panel:focus-visible { outline: 2px solid var(--color-outline-focus); }
        `);
        assert.equal(res.status, 0, res.output);
    });

    it('fails when a raw pixel border-radius is introduced', () => {
        const res = runGuardOnFixture('.bad { border-radius: 12px; }');
        assert.notEqual(res.status, 0);
        assert.match(res.output, /raw border-radius literals/);
    });

    it('fails when a non-CTA pill radius is introduced', () => {
        const res = runGuardOnFixture('.status-chip { border-radius: var(--radius-full); }');
        assert.notEqual(res.status, 0);
        assert.match(res.output, /non-allowlisted --radius-full/);
    });

    it('fails when a 2px non-focus border is introduced', () => {
        const res = runGuardOnFixture('.mail-item { border-left: 2px solid var(--color-border); }');
        assert.notEqual(res.status, 0);
        assert.match(res.output, /non-focus borders thicker than 1px/);
    });
});
