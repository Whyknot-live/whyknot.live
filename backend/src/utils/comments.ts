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
 * Moderation (Q6, Jay 5 Dec 2026): a comment is live the moment it is stored, a maker
 * session can report it (one `comment_reports` row per reporter), and an admin can hide
 * or restore it. Hidden rows are dropped here, the one place the public thread is shaped;
 * a row with no `status` is legacy and stays published (`commentStatusOf`).
 *
 * Text is stored as plain text and rendered as text by the page (`textContent`, never
 * `innerHTML`). `cleanBody` therefore normalises what a human typed - trims, collapses runs of
 * whitespace, drops control characters - and refuses anything outside two characters and two
 * thousand. It is not an HTML sanitiser and must never be used as one.
 */
import { randomBytes } from 'node:crypto'

export const COMMENTS_COLLECTION = 'comments'
export const COMMENT_REPORTS_COLLECTION = 'comment_reports'

/** A submission the public board can show; the same string `routes/votes.ts` filters on. */
export const PUBLIC_LAUNCH_STATUS = 'approved'

/** How many rows one page load reads. Replies ride with their root, so this covers a thread. */
export const COMMENT_PAGE_SIZE = 200

/** The form's own `minlength`/`maxlength` must agree with these two numbers. */
export const MIN_COMMENT_BODY = 2
export const MAX_COMMENT_BODY = 2000

export type CommentStatus = 'published' | 'hidden'

export type CommentDocument = {
    commentId: string
    slug: string
    authorHandle: string
    authorName: string
    body: string
    parentId: string | null
    createdAt: Date
    /** Absent on rows written before moderation (Q6); those publish as before. */
    status?: CommentStatus
    reportCount?: number
    moderatedAt?: Date | null
}

/** One row per (comment, reporter): a second report by the same person is not a second vote. */
export type CommentReportDocument = {
    commentId: string
    slug: string
    reporterHandle: string
    createdAt: Date
}

/**
 * The status of a stored row, with the legacy rule applied - the same shape as
 * `reviewStatusOf` in `utils/reviews.ts`: a row with no status (or any value that is
 * not 'hidden') is published, so every comment written before moderation stays live.
 * Comments are live-on-post (Jay, 5 Dec 2026); only an explicit 'hidden' removes one.
 */
export function commentStatusOf(row: Record<string, unknown> | null | undefined): CommentStatus {
    return row?.status === 'hidden' ? 'hidden' : 'published'
}

/** True unless a moderator has hidden the row. */
export function isPublishedComment(row: Record<string, unknown> | null | undefined): CommentStatus {
    return commentStatusOf(row) === 'published'
}

/**
 * The visible delta of taking `targetId` to `targetStatus`, over one launch's rows.
 *
 * The board count (`submissions.comments`) must move by the number of comments a reader
 * can actually see before and after, and `readThread` visibility is more than a row's own
 * status: a reply is visible only while its parent is published (a hidden root orphans
 * its replies on the page without touching their rows). So the move is the difference of
 * the two visible counts over the same snapshot - hiding a root moves `-(1 + its
 * currently-published replies)`, restoring it recomputes at restore time (a reply hidden
 * meanwhile stays excluded), acting on a reply under a hidden parent moves 0, and a reply
 * under a published parent moves ±1. Pure, so the snapshot is the caller's; the row that
 * changes is read with `targetStatus`, every other row as stored.
 */
export function visibleDeltaOfModeration(
    rows: readonly Record<string, unknown>[],
    targetId: string,
    targetStatus: CommentStatus,
): number {
    const byId = new Map<string, Record<string, unknown>>()
    for (const row of rows) {
        const id = typeof row.commentId === 'string' ? row.commentId : null
        if (id) byId.set(id, row)
    }
    if (!byId.has(targetId)) return 0

    const visibleCount = (applyTarget: boolean): number => {
        const statusOf = (row: Record<string, unknown>): CommentStatus =>
            applyTarget && row.commentId === targetId ? targetStatus : commentStatusOf(row)
        let visible = 0
        for (const row of rows) {
            if (statusOf(row) !== 'published') continue
            const parentId = typeof row.parentId === 'string' && row.parentId ? row.parentId : null
            if (parentId) {
                const parent = byId.get(parentId)
                if (!parent || statusOf(parent) !== 'published') continue
            }
            visible += 1
        }
        return visible
    }

    return visibleCount(true) - visibleCount(false)
}

/** The row to insert for a report, or null when it cannot name a reporter. */
export function buildCommentReportDocument(input: {
    commentId: string
    slug: string
    reporterHandle: string
    now: Date
}): CommentReportDocument | null {
    const id = input.commentId.trim()
    const slug = input.slug.trim()
    const reporterHandle = input.reporterHandle.trim().toLowerCase()
    if (!id || !slug || !reporterHandle) return null
    return { commentId: id, slug, reporterHandle, createdAt: input.now }
}

/** MongoDB's duplicate-key code: the fence's answer for a second report by one reporter. */
export function isDuplicateCommentReportError(err: unknown): boolean {
    return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 11000
}

/** The fence: one stored id per comment, including same-second posts by one handle. */
export const COMMENT_UNIQUE_INDEX: Record<string, 1 | -1> = { commentId: 1 }

/** The fence: one `comment_reports` row per (comment, reporter). */
export const COMMENT_REPORT_UNIQUE_INDEX: Record<string, 1 | -1> = { commentId: 1, reporterHandle: 1 }

/** The shape the page renders, and the only shape `readThread` will hand back. */
export type ThreadComment = {
    id: string
    author: string
    handle?: string
    time: string
    body: string
    replies?: ThreadComment[]
}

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
    let out = ''
    for (const char of text) {
        const code = char.codePointAt(0) ?? 0
        if (code === 0x0a || code === 0x09) {
            out += char
            continue
        }
        if (code < 0x20 || code === 0x7f) continue
        out += char
    }
    return out
}

export function cleanBody(raw: unknown): string | null {
    if (typeof raw !== 'string') return null
    const collapsed = stripControlCharacters(raw)
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    const length = collapsed.length
    if (length < MIN_COMMENT_BODY || length > MAX_COMMENT_BODY) return null
    return collapsed
}

/** Entropy separates same-second posts while the legacy time-and-handle prefix stays readable. */
export function commentId(now: Date, suffix: string): string {
    const stamp = now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
    return `${stamp}${suffix.toLowerCase()}-${randomBytes(8).toString('hex')}`
}

export type BuildCommentInput = {
    slug: string
    authorHandle: string
    authorName?: string
    body: unknown
    parentId?: string | null
    now: Date
    suffix?: string
}

/** The row to insert, or null when the input is not a comment. */
export function buildCommentDocument(input: BuildCommentInput): CommentDocument | null {
    const slug = input.slug.trim()
    const handle = input.authorHandle.trim().toLowerCase()
    if (!slug || !handle) return null

    const body = cleanBody(input.body)
    if (!body) return null

    const parentId = typeof input.parentId === 'string' && input.parentId.trim() ? input.parentId.trim() : null
    const name = (input.authorName ?? '').trim() || input.authorHandle.trim()

    return {
        commentId: commentId(input.now, input.suffix ?? handle.slice(0, 6)),
        slug,
        authorHandle: handle,
        authorName: name,
        body,
        parentId,
        createdAt: input.now,
    }
}

/**
 * Rows -> the thread the page renders: newest roots first, each root's replies oldest first, and
 * nothing below one level.
 *
 * A reply whose parent is missing (a comment on a deleted root) is dropped rather than promoted to
 * a root: promoting it would put words the reader never wrote in a place they chose differently.
 */
export function readThread(rows: Array<Record<string, unknown>>): ThreadComment[] {
    const roots: ThreadComment[] = []
    const byId = new Map<string, ThreadComment>()
    const repliesOf = new Map<string, ThreadComment[]>()

    const asComment = (row: Record<string, unknown>): ThreadComment | null => {
        const id = typeof row.commentId === 'string' ? row.commentId : null
        const body = typeof row.body === 'string' ? row.body : null
        const author = typeof row.authorName === 'string' ? row.authorName : null
        if (!id || !body || !author) return null
        const created = row.createdAt instanceof Date ? row.createdAt : null
        return {
            id,
            author,
            handle: typeof row.authorHandle === 'string' ? row.authorHandle : undefined,
            time: created ? created.toISOString() : new Date(0).toISOString(),
            body,
        }
    }

    for (const row of rows) {
        // A hidden comment never reaches a reader. Its replies go with it: with the root
        // gone they are orphans, and `readThread` drops orphans rather than promoting them.
        if (!isPublishedComment(row)) continue
        const comment = asComment(row)
        if (!comment) continue
        const parentId = typeof row.parentId === 'string' && row.parentId ? row.parentId : null
        if (parentId) {
            const list = repliesOf.get(parentId) ?? []
            list.push(comment)
            repliesOf.set(parentId, list)
            continue
        }
        byId.set(comment.id, comment)
        roots.push(comment)
    }

    for (const [parentId, replies] of repliesOf) {
        const root = byId.get(parentId)
        if (!root) continue
        replies.sort((a, b) => a.time.localeCompare(b.time))
        root.replies = replies
    }

    roots.sort((a, b) => b.time.localeCompare(a.time))
    return roots
}
