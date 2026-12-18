/**
 * Guards the shape of LaunchCardData (F8, 2026-12-11).
 *
 * `rank` was a dead required field on that interface: shownBadgeFor picks
 * only badge|sponsored (launch-badge.ts), and board rank arrives as a
 * separate optional prop on LaunchRow, never through launch.rank.
 * This reads the real launch-badge.ts (comments stripped) so the guard
 * bites on the interface itself, not on explanatory text.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function launchCardDataFields(source: string): string[] {
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const match = stripped.match(/interface\s+LaunchCardData\s*\{([\s\S]*?)\n\}/);
    assert.ok(match, 'launch-badge.ts must define the LaunchCardData interface');
    return [...match[1].matchAll(/(?:^|[;{])\s*(?:readonly\s+)?(\w+)\s*[?:]/gm)].map((m) => m[1]);
}

const realSource = readFileSync(new URL('./launch-badge.ts', import.meta.url), 'utf8');
const realFields = launchCardDataFields(realSource);

describe('the LaunchCardData shape', () => {
    it('has no rank field', () => {
        assert.equal(
            realFields.includes('rank'),
            false,
            `LaunchCardData must not declare rank; found fields: ${realFields.join(', ')}`,
        );
    });

    it('still has the core fields a launch card renders', () => {
        for (const field of ['slug', 'name', 'tagline', 'maker', 'votes', 'comments', 'badge', 'publishedAt']) {
            assert.ok(realFields.includes(field), `LaunchCardData must still declare ${field}`);
        }
    });

    it('negative control: the parser flags rank in a fixture interface', () => {
        const fixture = [
            'export interface LaunchCardData {',
            '    slug: string;',
            '    rank: number;',
            '    badge: LaunchBadge;',
            '}',
        ].join('\n');
        assert.ok(
            launchCardDataFields(fixture).includes('rank'),
            'parser must detect rank: number; in the fixture interface',
        );
    });

    it('negative control: the parser flags a readonly rank field', () => {
        const fixture = [
            'export interface LaunchCardData {',
            '    slug: string;',
            '    readonly rank: number;',
            '    badge: LaunchBadge;',
            '}',
        ].join('\n');
        assert.ok(
            launchCardDataFields(fixture).includes('rank'),
            'parser must detect readonly rank: number; in the fixture interface',
        );
    });

    it('negative control: the parser flags rank declared on the same line', () => {
        const fixture = [
            'export interface LaunchCardData {',
            '    slug: string; rank: number;',
            '    badge: LaunchBadge;',
            '}',
        ].join('\n');
        assert.ok(
            launchCardDataFields(fixture).includes('rank'),
            'parser must detect rank: number; declared after a semicolon on the same line',
        );
    });
});
