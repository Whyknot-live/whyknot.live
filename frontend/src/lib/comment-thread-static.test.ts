/**
 * A static launch page must not claim the thread is empty.
 *
 * The page is built once, without a database, and `lib/comment-thread-client.ts` fills the thread
 * in the browser. The failure this guards against was live: the component printed "No comments
 * yet" in the built HTML for every launch, so a launch with stored comments painted a false
 * sentence until the client's fetch landed - and a reader with no JavaScript, or a slow fetch,
 * kept it.
 *
 * The decision is a single function so the component and the client cannot disagree about it.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { EMPTY_THREAD_COPY, staticThreadState } from './comments';

// Only comments are removed, and nothing else: the earlier helper also dropped every `{...}`
// expression, which deleted `{EMPTY_THREAD_COPY}` and made this file fail on correct code.
const withoutComments = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

describe('what a built thread may say', () => {
    it('never says the thread is empty on a page a client will fill', () => {
        // 0 stored comments is the build-time array; the client has not asked yet.
        assert.equal(staticThreadState(0, true), 'awaiting-client');
        // Two stored comments still cannot be in the HTML: it was built without a database.
        assert.equal(staticThreadState(2, true), 'awaiting-client');
    });

    it('keeps the honest empty state where no client will fill the thread', () => {
        // design-system.astro renders the thread with no slug and no client: an empty list there
        // is the whole truth, so the sentence is accurate.
        assert.equal(staticThreadState(0, false), 'empty');
    });

    it('prints comments when it is handed them', () => {
        assert.equal(staticThreadState(2, false), 'filled');
    });
});

describe('the thread takes its state from that decision', () => {
    const thread = readFileSync(new URL('../components/CommentThread.astro', import.meta.url), 'utf8');

    it('asks the decision instead of testing the array itself', () => {
        assert.match(thread, /staticThreadState\(comments\.length, slug\.length > 0\)/);
    });

    it('does not print the empty sentence in the client-filled path', () => {
        const code = withoutComments(thread);
        // The sentence may only come from the shared constant, which only the 'empty' branch uses.
        assert.doesNotMatch(code, /No comments yet\./);
        assert.match(code, /state === 'empty'/);
        assert.match(code, /EMPTY_THREAD_COPY/);
    });
});

describe('one source of truth for the sentence', () => {
    it('the client prints the same constant the component does', () => {
        const client = readFileSync(new URL('./comment-thread-client.ts', import.meta.url), 'utf8');
        assert.match(client, /EMPTY_THREAD_COPY/);
        assert.doesNotMatch(client, /'No comments yet\. Thoughtful questions get the best maker replies\.'/);
        assert.ok(EMPTY_THREAD_COPY.startsWith('No comments yet.'));
    });
});
