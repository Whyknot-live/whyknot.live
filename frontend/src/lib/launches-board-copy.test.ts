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
import { readSource, stripAstroComments } from './guard-helpers';

const page = readSource(import.meta.url, '../pages/launches/index.astro');

const LINE = 'Only launches that have already gone live appear here.';

const hasNoRunwayClaim = (source: string): boolean => {
    const clean = stripAstroComments(source);
    return !/runway is clear/i.test(clean) && !/your move, makers/i.test(clean);
};

const placesBoardNoteOutsideConditional = (source: string): boolean => {
    const clean = stripAstroComments(source);
    const branchStart = clean.indexOf('{board.length > 0 ? (');
    const punAt = clean.indexOf('punSeed="launches-empty"');
    const branchClose = punAt === -1 ? -1 : clean.indexOf(')}', punAt);
    if (branchStart === -1 || branchClose === -1 || branchClose < branchStart) return false;
    const conditional = clean.slice(branchStart, branchClose);
    return clean.includes(LINE) && !conditional.includes(LINE);
};

describe('the launches board copy', () => {
    it('never claims the runway is clear', () => {
        assert.strictEqual(hasNoRunwayClaim(page), true);
    });

    it('negative control: restoring runway-is-clear copy fails the claim guard', () => {
        assert.strictEqual(hasNoRunwayClaim('<p>The runway is clear: your move, makers.</p>'), false);
    });

    it('states the one thing the board can prove, where every reader sees it', () => {
        assert.strictEqual(placesBoardNoteOutsideConditional(page), true);
    });

    it('negative control: moving the board note inside the empty branch fails the placement guard', () => {
        const insideBranch = `{board.length > 0 ? (<ol></ol>) : (<EmptyState punSeed="launches-empty" body="${LINE}" />)}`;
        assert.strictEqual(placesBoardNoteOutsideConditional(insideBranch), false);
    });
});
