/**
 * The launch discussion on a static page.
 *
 * The launch page is built once and served from a CDN, so the thread cannot be in the HTML: there
 * is no database at build time. This module fills it in the browser instead - and it is careful
 * about two things a comment thread gets wrong.
 *
 * 1. Nothing is invented. An empty thread shows the empty state the page was built with, an
 *    outage shows an honest "could not load" line, and a comment appears only after the server
 *    answered with one and the thread was read again. There is no optimistic insert: a comment
 *    that failed to save must never look saved.
 * 2. Text is text. Every body, name and handle goes in with `textContent`. This module builds DOM
 *    nodes and never a markup string, so there is no path from a stored comment to injected HTML -
 *    which is why there is no sanitiser anywhere in the feature.
 */

import {
    EMPTY_THREAD_COPY,
    MAX_BODY,
    MIN_BODY,
    listComments,
    postComment,
    reportComment,
    type ThreadComment,
} from './comments'
import { createAsyncRead, renderCompactError } from './async-read'
import { readAnyMakerSession } from './maker-session'

export interface MountOptions {
    apiBase: string
    slug: string
}

function el<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    className?: string,
    text?: string
): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
}

/** The monogram the server-rendered avatar shows, so a client comment looks like a built one. */
function initials(name: string): string {
    return name
        .split(/\s+/)
        .filter(Boolean)
        .map((part) => part.charAt(0))
        .join('')
        .slice(0, 2)
        .toUpperCase()
}

function commentNode(comment: ThreadComment, isReply = false): HTMLLIElement {
    const item = el('li')
    const article = el('article', 'comment')
    article.dataset.comment = comment.id

    const avatar = el('span', 'avatar', initials(comment.author))
    avatar.dataset.size = 'sm'
    avatar.setAttribute('aria-hidden', 'true')

    const main = el('div', 'comment-main')
    const meta = el('div', 'comment-meta')
    meta.append(el('strong', undefined, comment.author))
    if (comment.handle) meta.append(el('span', undefined, `@${comment.handle}`))
    const stamp = el(
        'time',
        undefined,
        new Date(comment.time).toLocaleDateString('en-US', {
            day: 'numeric',
            month: 'short',
            year: 'numeric',
        })
    )
    stamp.dateTime = comment.time
    meta.append(stamp)

    main.append(meta, el('p', 'comment-body', comment.body))

    // Report reaches a human moderator (Q6); the click is wired in mountCommentThread,
    // because only the mount knows the session, the slug and the page's status line.
    const reportButton = el('button', 'btn btn-ghost btn-sm comment-report', 'Report')
    // `.comment-main` is a grid, whose items stretch by default; a report control hugs
    // its label instead of taking the whole comment width.
    reportButton.style.justifySelf = 'start'
    reportButton.type = 'button'
    reportButton.dataset.commentReport = comment.id
    reportButton.setAttribute('aria-label', `Report comment by ${comment.author}`)
    main.append(reportButton)

    if (!isReply && comment.replies && comment.replies.length > 0) {
        const replies = el('ol', 'comment-replies')
        for (const reply of comment.replies) replies.append(commentNode(reply, true))
        main.append(replies)
    }

    article.append(avatar, main)
    item.append(article)
    return item
}

/** Replace the whole thread. Called with what the server sent, never with a guess. */
function render(thread: HTMLElement, comments: ThreadComment[]): void {
    thread.replaceChildren()

    if (comments.length === 0) {
        thread.append(el('p', 'card-tagline', EMPTY_THREAD_COPY))
        return
    }

    const list = el('ol', 'comment-list')
    for (const comment of comments) list.append(commentNode(comment))
    thread.append(list)
}

/**
 * Wire one launch page: read the thread, then wire the form.
 *
 * A reader with no session keeps the honest disabled form the page was built with; nothing here
 * pretends to be signed in. The form is enabled after a successful read, because a form that can
 * only fail is a lie told in advance.
 */
export async function mountCommentThread(root: HTMLElement, options: MountOptions): Promise<void> {
    const thread = root.querySelector<HTMLElement>('[data-comment-thread]')
    const form = root.querySelector<HTMLFormElement>('[data-comment-post]')
    if (!thread) return

    const status = form?.querySelector<HTMLElement>('[data-comment-status]') ?? null
    const say = (message: string, tone: 'note' | 'error'): void => {
        if (!status) return
        status.textContent = message
        status.dataset.tone = tone
        status.hidden = message.length === 0
    }

    const session = readAnyMakerSession(undefined, options.slug)

    // Wire every rendered Report button. render() replaces the thread's nodes outright,
    // so wiring after each render cannot double-wire a button that is still on the page.
    const wireReports = (): void => {
        for (const button of thread.querySelectorAll<HTMLButtonElement>('[data-comment-report]')) {
            if (button.dataset.reportWired === '1') continue
            button.dataset.reportWired = '1'
            button.addEventListener('click', async () => {
                if (!session) {
                    say('Sign in with a maker session to report a comment.', 'error')
                    return
                }
                const commentId = button.dataset.commentReport ?? ''
                if (!commentId || button.disabled) return
                button.disabled = true
                say('Reporting...', 'note')
                const reported = await reportComment({
                    apiBase: options.apiBase,
                    slug: options.slug,
                    commentId,
                    token: session.token,
                })
                if (reported.kind === 'ok') {
                    button.textContent = 'Reported'
                    say('Thanks. A moderator will look at that comment.', 'note')
                    return
                }
                button.disabled = false
                const reportMessages: Record<string, string> = {
                    unauthorized: 'Your session has ended. Submit a launch again in this browser to report a comment.',
                    not_found: 'That comment is no longer on this launch.',
                    unavailable: 'Reporting is unavailable just now. Nothing was reported.',
                    unconfigured: 'Reporting is not available on this build.',
                    failed: 'That comment was not reported. Try again in a moment.',
                }
                say(reportMessages[reported.kind] ?? reportMessages.failed, 'error')
            })
        }
    }

    let formWired = false
    const wireForm = (): void => {
        if (formWired || !form) return
        const textarea = form.querySelector<HTMLTextAreaElement>('textarea')
        const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')
        if (!textarea || !submit) return

        // A reader with no session keeps the disabled box and the sign-in link beside it. Enabling a
        // form that can only answer "sign in first" is a lie told in advance.
        if (!session) return

        formWired = true
        textarea.disabled = false
        textarea.placeholder = 'Ask a question, share a use case, compare alternatives...'
        submit.disabled = false
        form.querySelector<HTMLElement>('[data-comment-signin]')?.remove()

        let sending = false
        form.addEventListener('submit', async (event) => {
            event.preventDefault()
            if (sending) return

            const body = textarea.value.trim()
            if (body.length < MIN_BODY) {
                say(`A comment needs at least ${MIN_BODY} characters.`, 'error')
                return
            }
            if (body.length > MAX_BODY) {
                say(`A comment can be at most ${MAX_BODY} characters.`, 'error')
                return
            }

            sending = true
            submit.disabled = true
            say('Posting...', 'note')

            const posted = await postComment({
                apiBase: options.apiBase,
                slug: options.slug,
                token: session.token,
                body,
            })

            sending = false
            submit.disabled = false

            if (posted.kind === 'ok') {
                textarea.value = ''
                // Read the thread again rather than splicing the new comment in: the server's order
                // and the replies it carries are the truth, and a local insert would be a guess.
                const again = await listComments({ apiBase: options.apiBase, slug: options.slug })
                if (again.kind === 'ok') {
                    render(thread, again.comments)
                    wireReports()
                }
                say('Posted.', 'note')
                return
            }

            const messages: Record<string, string> = {
                unauthorized: 'Your session has ended. Submit a launch again in this browser to comment.',
                not_found: 'This launch is no longer on the board.',
                too_short: `A comment needs at least ${MIN_BODY} characters.`,
                too_long: `A comment can be at most ${MAX_BODY} characters.`,
                invalid_parent: 'That reply has no comment to sit under any more.',
                unavailable: 'The discussion is unavailable just now. Your comment was not saved.',
                unconfigured: 'Comments are not available on this build.',
                failed: 'Your comment was not saved. Your words are still here; try again in a moment.',
            }
            say(messages[posted.kind] ?? messages.failed, 'error')
        })
    }

    const controller = createAsyncRead<ThreadComment[]>({
        read: async () => {
            const loaded = await listComments({ apiBase: options.apiBase, slug: options.slug })
            if (loaded.kind === 'unconfigured') {
                thread.replaceChildren()
                return { status: 'empty' }
            }
            if (loaded.kind === 'not_found') {
                thread.replaceChildren()
                return { status: 'empty' }
            }
            if (loaded.kind === 'unavailable') {
                return {
                    status: 'error',
                    message: 'The discussion is not reachable right now. Nothing has been lost.',
                }
            }
            if (loaded.kind === 'failed') {
                return {
                    status: 'error',
                    message: 'The discussion could not be loaded.',
                }
            }
            return { status: 'ready', data: loaded.comments }
        },
        onState: (state) => {
            if (state.status === 'loading') {
                // Pending state (J-22): the built thread ships empty while the client fills it, so
                // paint an honest loading line before the fetch instead of a blank gap that then pops.
                const loading = el('p', 'card-tagline', 'Loading the discussion…')
                loading.dataset.commentLoading = ''
                loading.setAttribute('role', 'status')
                thread.replaceChildren(loading)
                return
            }
            if (state.status === 'error') {
                renderCompactError(thread, {
                    message: state.message ?? 'The discussion could not be loaded.',
                    onRetry: () => {
                        void controller.retry()
                    },
                })
                return
            }
            if (state.status === 'empty') {
                thread.replaceChildren()
                return
            }
            render(thread, state.data)
            wireReports()
            wireForm()
        },
    })

    await controller.run()
}
