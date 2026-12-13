/**
 * The launch page's discussion has to be wired, not decorated.
 *
 * The page is static, so `CommentThread` is rendered with no comments and a client module fills it
 * from the API. The failure this guards against is the one that was true before this unit: a
 * thread and a form that look finished on the page and are connected to nothing. A test that only
 * checked the markup would pass on that page, so these assertions check the wiring - the mount
 * script, the slug the client asks for, and the store behind it.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');

describe('the launch page discussion', () => {
    const page = read('../pages/launches/[slug].astro');

    it('mounts the comment client on the page', () => {
        assert.match(page, /import \{ mountCommentThread \} from '\.\.\/\.\.\/lib\/comment-thread-client'/);
        assert.match(page, /mountCommentThread\(section, \{ apiBase, slug \}\)/);
    });

    it('tells the client which launch it is looking at', () => {
        // Without the slug the client has nothing to ask for and silently renders nothing, which
        // looks exactly like a launch nobody has commented on.
        assert.match(page, /data-comment-section/);
        assert.match(page, /data-launch=\{launch\.slug\}/);
        assert.match(page, /<CommentThread comments=\{\[\]\} slug=\{launch\.slug\} \/>/);
    });

    it('guards the mount so two scripts cannot wire the same section twice', () => {
        assert.match(page, /dataset\.commentWired === '1'/);
    });
});

describe('the thread and the form carry the hooks the client needs', () => {
    it('the thread has one container the client fills', () => {
        const thread = read('../components/CommentThread.astro');
        assert.match(thread, /data-comment-thread/);
        assert.match(thread, /data-comment-slug=\{slug\}/);
        // The built page must not claim the thread is empty: a launch with stored comments painted
        // "No comments yet" until the client's fetch landed. The decision lives in lib/comments.ts
        // and is guarded in comment-thread-static.test.ts.
        assert.match(thread, /staticThreadState\(comments\.length, slug\.length > 0\)/);
    });

    it('the form has a status line and the store\u2019s own limits', () => {
        const form = read('../components/CommentForm.astro');
        assert.match(form, /data-comment-status/);
        assert.match(form, /minlength="2"/);
        assert.match(form, /maxlength="2000"/);
        // Rendered disabled: without JavaScript there is nothing to post to, and the page says so
        // by leaving the control visibly unavailable rather than failing on submit.
        assert.match(form, /<textarea[\s\S]*?disabled[\s\S]*?>/);
    });
});

describe('the Report control', () => {
    const client = read('../lib/comment-thread-client.ts');

    // The one check both the real source and the negative-control fixtures go through:
    // a Report button exists AND its click path calls reportComment().
    const hasReportWiring = (source: string): boolean =>
        source.includes("el('button'") &&
        source.includes("'Report'") &&
        source.includes('commentReport') &&
        /reportComment\(/.test(source);

    it('renders a Report button per comment wired to reportComment()', () => {
        assert.strictEqual(
            hasReportWiring(client),
            true,
            'comment-thread-client must render Report and call reportComment()',
        );
        assert.match(client, /import \{[^}]*reportComment[^}]*\} from '\.\/comments'/);
    });

    it('negative control: a Report-looking button with no reportComment() call fails the same check', () => {
        const fixture = [
            "const btn = el('button', 'btn btn-ghost', 'Report')",
            'btn.dataset.commentReport = comment.id',
            'main.append(btn)',
        ].join('\n');
        assert.strictEqual(fixture.includes("'Report'"), true, 'the fixture still shows a Report button');
        assert.strictEqual(hasReportWiring(fixture), false, 'a button that reports nothing must fail the guard');

        const callOnly = 'void reportComment({ apiBase, slug, commentId: id, token })';
        assert.strictEqual(hasReportWiring(callOnly), false, 'a call with no rendered control must also fail');
    });

    it('the launch page publishes the moderation rule beside the thread', () => {
        const page = read('../pages/launches/[slug].astro');
        assert.match(page, /Report/);
        assert.match(page, /moderator\s+can\s+hide/);
    });
});

describe('the client never invents a comment', () => {
    const client = read('../lib/comment-thread-client.ts');

    it('prints server text with textContent and builds no markup', () => {
        assert.match(client, /textContent/);
        assert.doesNotMatch(client, /innerHTML/);
        assert.doesNotMatch(client, /insertAdjacentHTML/);
    });

    it('reads the thread again after a post instead of splicing a guess in', () => {
        const afterPost = client.slice(client.indexOf("if (posted.kind === 'ok')"));
        assert.match(afterPost, /listComments\(/);
        assert.match(afterPost, /render\(thread, again\.comments\)/);
    });

    it('keeps the reader\u2019s words when a post fails', () => {
        // The failure path must not clear the box: the text is the reader's work.
        const failure = client.slice(client.indexOf('const messages: Record<string, string>'));
        assert.doesNotMatch(failure, /textarea\.value = ''/);
    });
});
