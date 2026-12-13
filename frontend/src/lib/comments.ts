/**
 * The launch discussion, from the browser.
 *
 * Same discipline as `lib/boost.ts`: the page never invents a comment and never guesses at a
 * refusal. A list that cannot be trusted is `failed`, an empty thread is a real answer (`ok` with
 * no comments), and a post that is too short or too long is refused here rather than spent on a
 * round trip the page already knows the answer to.
 *
 * The token travels in the `Authorization` header and nowhere else, so it cannot reach a referrer
 * or a server log through the URL.
 *
 * Bodies are printed with `textContent` by the page. This module never builds markup, and nothing
 * in it may start doing so: the thread is plain text by design, which is why there is no sanitiser
 * anywhere in the path.
 */

/** The form's own `minlength`/`maxlength` must agree with these two numbers. */
export const MIN_BODY = 2;
export const MAX_BODY = 2000;

/** What a thread says when the list it was given is the whole truth and it is empty. */
export const EMPTY_THREAD_COPY = 'No comments yet. Thoughtful questions get the best maker replies.';

export type StaticThreadState = 'filled' | 'awaiting-client' | 'empty';

/**
 * What a thread may say in the HTML that was built for it.
 *
 * The launch page is built once, without a database, and `lib/comment-thread-client.ts` fills the
 * thread from the comments API in the browser. So built HTML cannot know whether comments are
 * stored: it must claim nothing and let the client say the truth - including `EMPTY_THREAD_COPY`
 * when the server's answer really is an empty list. A thread with no client at all (no slug, as on
 * the design-system page) may print the empty sentence, because there an empty list is the whole
 * truth.
 */
export function staticThreadState(count: number, clientFills: boolean): StaticThreadState {
    // The client comes first: when one is about to fill the thread, built HTML knows nothing about
    // what is stored, so it says nothing - whatever array it was handed at build time.
    if (clientFills) return 'awaiting-client';
    if (count > 0) return 'filled';
    return 'empty';
}

export type ThreadComment = {
    id: string;
    author: string;
    handle?: string;
    time: string;
    body: string;
    replies?: ThreadComment[];
};

export type ListResult =
    | { kind: 'ok'; comments: ThreadComment[] }
    | { kind: 'not_found' }
    | { kind: 'unavailable' }
    | { kind: 'unconfigured' }
    | { kind: 'failed'; status: number };

export type PostResult =
    | { kind: 'ok'; comment: ThreadComment }
    | { kind: 'unauthorized' }
    | { kind: 'not_found' }
    | { kind: 'unavailable' }
    | { kind: 'too_short' }
    | { kind: 'too_long' }
    | { kind: 'invalid_parent' }
    | { kind: 'unconfigured' }
    | { kind: 'failed'; status: number };

export type ReportResult =
    | { kind: 'ok' }
    | { kind: 'unauthorized' }
    | { kind: 'not_found' }
    | { kind: 'unavailable' }
    | { kind: 'unconfigured' }
    | { kind: 'failed'; status: number };

export function commentsUrl(apiBase: string, slug: string): string {
    const base = apiBase.trim().replace(/\/+$/, '');
    return `${base}/api/launches/${encodeURIComponent(slug)}/comments`;
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** A comment the page can print, or null. Anything missing means the answer is not usable. */
function asComment(value: unknown): ThreadComment | null {
    if (!value || typeof value !== 'object') return null;
    const row = value as Record<string, unknown>;
    if (!isText(row.id) || !isText(row.author) || !isText(row.body) || !isText(row.time)) {
        return null;
    }
    const comment: ThreadComment = {
        id: row.id,
        author: row.author,
        time: row.time,
        body: row.body,
    };
    if (isText(row.handle)) comment.handle = row.handle;
    if (Array.isArray(row.replies)) {
        const replies = row.replies.map(asComment).filter((item): item is ThreadComment => item !== null);
        if (replies.length !== row.replies.length) return null;
        comment.replies = replies;
    }
    return comment;
}

export async function listComments(input: {
    apiBase: string;
    slug: string;
    fetchImpl?: typeof fetch;
}): Promise<ListResult> {
    const base = input.apiBase.trim();
    if (!base) return { kind: 'unconfigured' };

    const doFetch = input.fetchImpl ?? fetch;

    let response: Response;
    try {
        response = await doFetch(commentsUrl(base, input.slug));
    } catch {
        return { kind: 'failed', status: 0 };
    }

    if (response.status === 404) return { kind: 'not_found' };
    if (response.status === 503) return { kind: 'unavailable' };
    if (!response.ok) return { kind: 'failed', status: response.status };

    let body: { comments?: unknown };
    try {
        body = (await response.json()) as { comments?: unknown };
    } catch {
        return { kind: 'failed', status: response.status };
    }

    if (!Array.isArray(body.comments)) return { kind: 'failed', status: response.status };
    const comments = body.comments.map(asComment).filter((comment): comment is ThreadComment => comment !== null);
    if (comments.length !== body.comments.length) return { kind: 'failed', status: response.status };

    return { kind: 'ok', comments };
}

export async function postComment(input: {
    apiBase: string;
    slug: string;
    token: string;
    body: string;
    parentId?: string;
    fetchImpl?: typeof fetch;
}): Promise<PostResult> {
    const base = input.apiBase.trim();
    if (!base) return { kind: 'unconfigured' };
    if (!input.token) return { kind: 'unauthorized' };

    const text = input.body.trim();
    if (text.length < MIN_BODY) return { kind: 'too_short' };
    if (text.length > MAX_BODY) return { kind: 'too_long' };

    const payload: { body: string; parentId?: string } = { body: text };
    if (input.parentId) payload.parentId = input.parentId;

    const doFetch = input.fetchImpl ?? fetch;

    let response: Response;
    try {
        response = await doFetch(commentsUrl(base, input.slug), {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${input.token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload),
        });
    } catch {
        return { kind: 'failed', status: 0 };
    }

    if (response.status === 401) return { kind: 'unauthorized' };
    if (response.status === 404) return { kind: 'not_found' };
    if (response.status === 503) return { kind: 'unavailable' };
    if (response.status === 400) {
        // One 400 covers a refused parent; the page's own limits were checked above, so this is
        // the parent case rather than a body the reader can fix by typing.
        return { kind: 'invalid_parent' };
    }
    if (!response.ok) return { kind: 'failed', status: response.status };

    let body: { comment?: unknown };
    try {
        body = (await response.json()) as { comment?: unknown };
    } catch {
        return { kind: 'failed', status: response.status };
    }

    const comment = asComment(body.comment);
    if (!comment) return { kind: 'failed', status: response.status };
    return { kind: 'ok', comment };
}

/**
 * Report one comment to a human moderator (Q6). Same discipline as `postComment`: the
 * maker-session token travels in the `Authorization` header only, and a build with no
 * API host or no session answers without touching the network. The report carries no
 * words of its own - the server stores which reporter flagged which comment, once.
 */
export async function reportComment(input: {
    apiBase: string;
    slug: string;
    commentId: string;
    token: string;
    fetchImpl?: typeof fetch;
}): Promise<ReportResult> {
    const base = input.apiBase.trim();
    if (!base) return { kind: 'unconfigured' };
    if (!input.token) return { kind: 'unauthorized' };

    const doFetch = input.fetchImpl ?? fetch;
    const url = `${commentsUrl(base, input.slug)}/${encodeURIComponent(input.commentId)}/report`;

    let response: Response;
    try {
        response = await doFetch(url, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${input.token}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({}),
        });
    } catch {
        return { kind: 'failed', status: 0 };
    }

    if (response.status === 401) return { kind: 'unauthorized' };
    if (response.status === 404) return { kind: 'not_found' };
    if (response.status === 503) return { kind: 'unavailable' };
    if (!response.ok) return { kind: 'failed', status: response.status };
    return { kind: 'ok' };
}
