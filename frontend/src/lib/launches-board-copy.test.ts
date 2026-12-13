/**
 * Guards the copy on the launches board (book row T-073, 5 Dec 2026).
 *
 * The board's empty state carried "the runway is clear: your move, makers." on
 * a page that reads nothing but launches already published for the board's day:
 * a rowless board means no launch is dated to that day, never that the queue or
 * the runway is clear. It also sat inside the empty branch, so the claim showed
 * up exactly when the page had least to back it. This reads the page from disk:
 * the things protected are wording and placement, which no browser check sees.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../pages/launches/index.astro', import.meta.url), 'utf8');

// The board is the page's one conditional region: rows, or the empty state.
// Everything outside it renders both ways, which is the only place a note about
// the board can hold whether or not the board has anything on it.
const branchStart = page.indexOf('{board.length > 0 ? (');
const branchClose = page.indexOf(')}', page.indexOf('punSeed="launches-empty"'));
const conditional =
    branchStart === -1 || branchClose === -1 || branchClose < branchStart ? null : page.slice(branchStart, branchClose);

const LINE = 'Only launches that have already gone live appear here.';

describe('the launches board copy', () => {
    it('never claims the runway is clear', () => {
        assert.doesNotMatch(page, /runway is clear/i, 'the page holds no queue or capacity data to prove it');
        assert.doesNotMatch(
            page,
            /your move, makers/i,
            'a note inside the empty state is a claim with nothing behind it',
        );
    });

    it('states the one thing the board can prove, where every reader sees it', () => {
        assert.ok(page.includes(LINE), 'the board note is missing');
        assert.ok(conditional !== null, 'the board conditional moved: re-check where the note renders');
        assert.ok(!conditional.includes(LINE), 'the note must render with rows and with none');
    });
});
