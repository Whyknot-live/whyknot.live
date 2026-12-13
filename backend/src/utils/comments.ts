/**
 * Launch comments: one row per comment, one reply level, our own database.
 *
 * GOAL row 05 (Jay, 5 Dec 2026): comments are their own unit before launch. The page had a
 * placeholder (`comments={[]}`) and a form that rendered disabled with no explanation; this is
 * the store half.
 *
 * What a comment is: the maker session's own handle, the display name it carries, the text, and
 * optionally a parent comment on the SAME launch. Nothing else - no IP, no user agent, no email.
 * A comment is public the moment it is stored, so nothing private is ever written beside it.
 *
 * One reply level, on purpose. A thread that nests deeper than one level is unreadable at 390px
 * and needs folding, hiding and a "continue this thread" affordance; the launch page says what it
 * is and stops. `readThread` drops anything deeper rather than silently flattening it, so a bug in
 * a client cannot turn into a wrongly nested page.
 *
 * Text is stored as plain text and rendered as text by the page (`textContent`, never
 * `innerHTML`). `cleanBody` therefore normalises what a human typed - trims, collapses runs of
 * whitespace, drops control characters - and refuses anything outside two characters and two
 * thousand. It is not an HTML sanitiser and must never be used as one.
 */

export const COMMENTS_COLLECTION = 'comments';

/** A submission the public board can show; the same string `routes/votes.ts` filters on. */
export const PUBLIC_LAUNCH_STATUS = 'approved';

/** How many rows one page load reads. Replies ride with their root, so this covers a thread. */
export const COMMENT_PAGE_SIZE = 200;

/** The form's own `minlength`/`maxlength` must agree with these two numbers. */
export const MIN_COMMENT_BODY = 2;
export const MAX_COMMENT_BODY = 2000;

export type CommentDocument = {
    commentId: string;
    slug: string;
    authorHandle: string;
    authorName: string;
    body: string;
    parentId: string | null;
    createdAt: Date;
};

/** The shape the page renders, and the only shape `readThread` will hand back. */
export type ThreadComment = {
    id: string;
    author: string;
    handle?: string;
    time: string;
    body: string;
    replies?: ThreadComment[];
};

/**
 * What a human typed, made storable - or null when it cannot be a comment at all.
 *
 * Whitespace is collapsed rather than preserved: a comment box that keeps forty newlines is a
 * comment that pushes everything else off the page. Line breaks inside a paragraph survive as
 * single newlines so a reader's two-line question does not become one long line.
 */
/**
 * Drop the characters no reader should ever receive, keeping the newline and tab a comment box
 * produces. Written as a code-point walk rather than a control-character class regex, the same
 * shape as `utils/reviews.ts`, so this file holds no invisible character of its own - and so the
 * project's lint rule against control-character regexes has nothing to refuse.
 */
function stripControlCharacters(text: string): string {
    let out = '';
    for (const char of text) {
        const code = char.codePointAt(0) ?? 0;
        if (code === 0x0a || code === 0x09) {
            out += char;
            continue;
        }
        if (code < 0x20 || code === 0x7f) continue;
        out += char;
    }
    return out;
}

export function cleanBody(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const collapsed = stripControlCharacters(raw)
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    const length = collapsed.length;
    if (length < MIN_COMMENT_BODY || length > MAX_COMMENT_BODY) return null;
    return collapsed;
}

/** A stable, sortable id: time first, so a listing needs no second index. */
export function commentId(now: Date, suffix: string): string {
    const stamp = now
        .toISOString()
        .replace(/[-:.TZ]/g, '')
        .slice(0, 14);
    return `${stamp}${suffix.toLowerCase()}`;
}

export type BuildCommentInput = {
    slug: string;
    authorHandle: string;
    authorName?: string;
    body: unknown;
    parentId?: string | null;
    now: Date;
    suffix?: string;
};

/** The row to insert, or null when the input is not a comment. */
export function buildCommentDocument(input: BuildCommentInput): CommentDocument | null {
    const slug = input.slug.trim();
    const handle = input.authorHandle.trim().toLowerCase();
    if (!slug || !handle) return null;

    const body = cleanBody(input.body);
    if (!body) return null;

    const parentId = typeof input.parentId === 'string' && input.parentId.trim() ? input.parentId.trim() : null;
    const name = (input.authorName ?? '').trim() || input.authorHandle.trim();

    return {
        commentId: commentId(input.now, input.suffix ?? handle.slice(0, 6)),
        slug,
        authorHandle: handle,
        authorName: name,
        body,
        parentId,
        createdAt: input.now,
    };
}

/**
 * Rows -> the thread the page renders: newest roots first, each root's replies oldest first, and
 * nothing below one level.
 *
 * A reply whose parent is missing (a comment on a deleted root) is dropped rather than promoted to
 * a root: promoting it would put words the reader never wrote in a place they chose differently.
 */
export function readThread(rows: Array<Record<string, unknown>>): ThreadComment[] {
    const roots: ThreadComment[] = [];
    const byId = new Map<string, ThreadComment>();
    const repliesOf = new Map<string, ThreadComment[]>();

    const asComment = (row: Record<string, unknown>): ThreadComment | null => {
        const id = typeof row.commentId === 'string' ? row.commentId : null;
        const body = typeof row.body === 'string' ? row.body : null;
        const author = typeof row.authorName === 'string' ? row.authorName : null;
        if (!id || !body || !author) return null;
        const created = row.createdAt instanceof Date ? row.createdAt : null;
        return {
            id,
            author,
            handle: typeof row.authorHandle === 'string' ? row.authorHandle : undefined,
            time: created ? created.toISOString() : new Date(0).toISOString(),
            body,
        };
    };

    for (const row of rows) {
        const comment = asComment(row);
        if (!comment) continue;
        const parentId = typeof row.parentId === 'string' && row.parentId ? row.parentId : null;
        if (parentId) {
            const list = repliesOf.get(parentId) ?? [];
            list.push(comment);
            repliesOf.set(parentId, list);
            continue;
        }
        byId.set(comment.id, comment);
        roots.push(comment);
    }

    for (const [parentId, replies] of repliesOf) {
        const root = byId.get(parentId);
        if (!root) continue;
        replies.sort((a, b) => a.time.localeCompare(b.time));
        root.replies = replies;
    }

    roots.sort((a, b) => b.time.localeCompare(a.time));
    return roots;
}
