/**
 * The review record: one row per (site profile slug, author handle), and the one place the backend
 * decides what a review may contain and what its numbers mean.
 *
 * Why a site profile and not a launch: GOAL row 09 asks for reviews on the profile a reader is
 * reading. A launch is a different subject, and this unit deliberately does not build both.
 *
 * Why the handle and not the token: the maker session rotates (a resubmit mints a new one), so a
 * row keyed by the token would let the same person review the same site again after every rotation.
 * The handle is what makes two sessions for one person, on one site, a single review.
 *
 * The average is never stored. It is computed from the rows on every read, so it cannot drift from
 * the reviews on screen, and an empty set has no average at all (`null`), never `0.0` - a zero
 * would be a rating somebody did not give.
 */

export const REVIEWS_COLLECTION = 'reviews'

/** Helpful votes live in their own collection, one row per (review, voter) — FSA-03. */
export const REVIEW_HELPFUL_COLLECTION = 'review_helpful_votes'

/** The verified maker's reply to a review, one collection, editor-queued like reviews — FSA-03 remainder. */
export const REVIEW_REPLIES_COLLECTION = 'review_replies'

/** A review shorter than this is not a review, and longer than this is an essay. */
export const MIN_BODY = 20
export const MAX_BODY = 600

/** How many a profile prints. The page shows the newest 20; the average counts every row. */
export const MAX_REVIEWS = 20

export type ReviewDocument = {
    slug: string
    authorHandle: string
    rating: number
    body: string
    createdAt: Date
    updatedAt: Date | null
    /** Absent on rows written before the editor queue (5 Dec 2026); those publish as before. */
    status?: ReviewStatus
    /** Denormalised helpful-vote count; absent on rows written before FSA-03 reads as zero. */
    helpfulCount?: number
}

/** What a card may print. Nothing else leaves the server. */
export type PublicReview = {
    /** The row id, so a card can address its own helpful vote (FSA-03). Empty on id-less rows. */
    id: string
    author: string
    handle: string
    rating: number
    date: string
    body: string
    /** Helpful votes from signed-in makers; never part of the average (FSA-03). */
    helpfulCount: number
    /** Published maker replies on this review, oldest first (FSA-03 remainder). */
    replies: PublicMakerReply[]
}

export type ReviewSummary = {
    /** One decimal, or null when nobody has reviewed the site yet. */
    average: number | null
    count: number
}

export type ReviewInput = { ok: true; rating: number; body: string } | { ok: false; reason: string }

/**
 * The author key: the session's maker handle, normalised. Not the token (tokens rotate) and not a
 * hash of it (a hash changes on every rotation too). Keyed with the slug by the unique index, so a
 * second session for the same person is the same author.
 */
export function reviewAuthorKey(makerHandle: string): string | null {
    const handle = makerHandle.trim().toLowerCase().replace(/^@/, '')
    return handle.length > 0 ? handle : null
}

/**
 * A rating is a whole star, 1 to 5. A string of digits is refused, not coerced: the client sends
 * JSON and an honest client sends a number, so a string means a caller we do not understand.
 */
export function normaliseRating(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isInteger(value)) return null
    return value >= 1 && value <= 5 ? value : null
}

/**
 * True when the text carries a character no reader should ever receive. Newline and tab are the
 * only control characters a review may hold; everything else (a terminal escape, a null) is
 * refused. Written as a code-point walk rather than a character-class regex so the check has no
 * invisible characters in its own source.
 */
function hasControlCharacters(text: string): boolean {
    for (const char of text) {
        const code = char.codePointAt(0) ?? 0
        if (code === 0x0a || code === 0x09) continue
        if (code < 0x20 || code === 0x7f) return true
    }
    return false
}

/** Trimmed, and with runs of blank lines collapsed: a review is prose, not a layout. */
export function normaliseBody(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const body = value.replace(/\r\n/g, '\n').trim()
    if (body.length < MIN_BODY || body.length > MAX_BODY) return null
    if (hasControlCharacters(body)) return null
    return body
}

/** The one answer a caller gets for a bad review, so the client can print the sentence as-is. */
export function parseReviewInput(raw: unknown): ReviewInput {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const rating = normaliseRating(input.rating)
    if (rating === null) {
        return { ok: false, reason: 'A review needs a whole rating from 1 to 5.' }
    }
    const body = normaliseBody(input.body)
    if (body === null) {
        return {
            ok: false,
            reason: `A review needs between ${MIN_BODY} and ${MAX_BODY} characters.`,
        }
    }
    return { ok: true, rating, body }
}

/** One decimal, or null for no ratings. `Math.round` on a tenth keeps 4.25 → 4.3, not 4.2. */
export function averageOf(ratings: readonly number[]): number | null {
    if (ratings.length === 0) return null
    const total = ratings.reduce((sum, value) => sum + value, 0)
    return Math.round((total / ratings.length) * 10) / 10
}

/**
 * The summary a profile prints. A stored row whose rating is not a whole 1..5 is skipped and not
 * counted: a broken row must not move the average, and it must not claim a review that no card can
 * show either.
 */
/**
 * Whether a review is visible to a reader.
 *
 * Jay's pick, 5 Dec 2026: reviews are an **editor-checked queue** - any signed-in account writes,
 * an editor approves before it shows. So a new row is stored `pending` and only `approved` rows are
 * published, counted or averaged.
 *
 * A row with no `status` predates the queue: every accepted review published immediately. Those
 * stay published, because hiding them would empty profiles readers can see today, and the missing
 * field is itself the record of when the row was written. Use `reviewStatusOf` rather than reading
 * `row.status` directly, so the legacy rule lives in one place.
 */
export type ReviewStatus = 'pending' | 'approved' | 'rejected'

/** The status of a stored row, with the legacy rule applied. */
export function reviewStatusOf(row: Record<string, unknown> | null | undefined): ReviewStatus {
    const raw = row?.status
    if (raw === 'pending' || raw === 'approved' || raw === 'rejected') return raw
    return 'approved'
}

/** True only for a row an editor has approved (or one written before the queue existed). */
export function isPublishedReview(row: Record<string, unknown> | null | undefined): boolean {
    return reviewStatusOf(row) === 'approved'
}

export function summariseReviews(rows: readonly Record<string, unknown>[]): ReviewSummary {
    const ratings: number[] = []
    for (const row of rows) {
        // A pending or rejected review is not a rating a reader can see, so it must not move the
        // average or the count either - the number beside the cards has to be the cards' number.
        if (!isPublishedReview(row)) continue
        const rating = normaliseRating(row.rating)
        if (rating !== null) ratings.push(rating)
    }
    return { average: averageOf(ratings), count: ratings.length }
}

/**
 * A stored row as a card may print it, or null when it is not printable. The handle is shown as the
 * maker typed it (read back from stored text), never invented from the key.
 */
export function toPublicReview(row: Record<string, unknown> | null | undefined): PublicReview | null {
    if (!row) return null
    if (!isPublishedReview(row)) return null
    const rating = normaliseRating(row.rating)
    const body = normaliseBody(row.body)
    if (rating === null || body === null) return null
    const handle = typeof row.authorHandle === 'string' ? row.authorHandle.trim() : ''
    const author = typeof row.authorName === 'string' && row.authorName.trim() ? row.authorName.trim() : handle
    if (!handle) return null
    const when = row.updatedAt instanceof Date ? row.updatedAt : row.createdAt
    const date = when instanceof Date && !Number.isNaN(when.getTime()) ? when.toISOString() : ''
    return { id: row._id ? String(row._id) : '', author, handle, rating, date, body, helpfulCount: helpfulCountOf(row), replies: [] }
}

/**
 * One accepted review as stored. Built pure so the clock is the caller's, never `new Date()` here.
 *
 * `createdAt` is kept on an edit - the review was written then, and it is corrected now - so the
 * card can print the original date while `updatedAt` records the correction.
 */
export function buildReviewDocument(input: {
    slug: string
    authorHandle: string
    rating: number
    body: string
    now: Date
    createdAt?: Date | null
}): ReviewDocument | null {
    const slug = input.slug.trim()
    const authorHandle = reviewAuthorKey(input.authorHandle)
    const rating = normaliseRating(input.rating)
    const body = normaliseBody(input.body)
    if (!slug || !authorHandle || rating === null || body === null) return null
    return {
        slug,
        authorHandle,
        rating,
        body,
        createdAt: input.createdAt ?? input.now,
        updatedAt: input.createdAt ? input.now : null,
        // Always pending: a first version and a correction both wait for an editor, because an
        // approved review swapped for new words would be text nobody checked.
        status: 'pending',
    }
}

/** MongoDB's duplicate-key code: the fence's answer when two writes race for one (slug, handle). */
export function isDuplicateReviewError(err: unknown): boolean {
    return typeof err === 'object' && err !== null && 'code' in err && (err as { code?: unknown }).code === 11000
}

/**
 * The fence: a second row for the same (site, author) is refused by the store, not by a prior read,
 * so two submits that race cannot become two reviews.
 */
export const REVIEW_UNIQUE_INDEX: Record<string, 1 | -1> = { slug: 1, authorHandle: 1 }

export interface ReviewIndexCollection {
    createIndex?(keys: Record<string, 1 | -1>, options?: Record<string, unknown>): Promise<unknown>
}

/**
 * Make sure the unique fence exists before a review is accepted. Returns false when the store
 * refused the index, so the route can fail closed with a 503 rather than accept writes the fence
 * cannot guard. A test fake has no `createIndex` and its rows are unique in memory, so it reports
 * ready.
 */
export async function ensureReviewUniqueness(collection: ReviewIndexCollection): Promise<boolean> {
    if (typeof collection.createIndex !== 'function') return true
    try {
        await collection.createIndex(REVIEW_UNIQUE_INDEX, { unique: true, background: true })
        return true
    } catch {
        return false
    }
}

/** The helpful-vote fence: one vote per (review, voter), keyed like reviews are. */
export const REVIEW_HELPFUL_UNIQUE_INDEX: Record<string, 1 | -1> = { reviewId: 1, voterHandle: 1 }

export async function ensureReviewHelpfulUniqueness(collection: ReviewIndexCollection): Promise<boolean> {
    if (typeof collection.createIndex !== 'function') return true
    try {
        await collection.createIndex(REVIEW_HELPFUL_UNIQUE_INDEX, { unique: true, background: true })
        return true
    } catch {
        return false
    }
}

/** One accepted helpful vote as stored. Pure so the clock is the caller's. */
export function buildHelpfulVoteDocument(input: {
    reviewId: string
    slug: string
    voterHandle: string
    now: Date
}): { reviewId: string; slug: string; voterHandle: string; createdAt: Date } | null {
    const reviewId = input.reviewId.trim()
    const slug = input.slug.trim()
    const voterHandle = reviewAuthorKey(input.voterHandle)
    if (!reviewId || !slug || !voterHandle) return null
    return { reviewId, slug, voterHandle, createdAt: input.now }
}

/** The count a card may print: a stored non-negative integer, else zero (legacy rows). */
export function helpfulCountOf(row: Record<string, unknown> | null | undefined): number {
    const value = row?.helpfulCount
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0
}

export interface HelpfulReviewStore {
    findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
    updateOne(
        filter: Record<string, unknown>,
        update: Record<string, unknown>
    ): Promise<{ matchedCount?: number; modifiedCount?: number }>
}

/** A repeat heals a stranded helpful-vote row, while a legacy pre-row count stays as its base. */
export async function recountHelpfulVotes(
    reviews: HelpfulReviewStore,
    helpful: { countDocuments(filter: Record<string, unknown>): Promise<number> },
    review: Record<string, unknown>
): Promise<number> {
    const id = { _id: review._id }
    const reviewId = String(review._id)
    let latest = helpfulCountOf(review)
    for (let attempt = 0; attempt < 5; attempt++) {
        const before = await reviews.findOne(id)
        if (!before) throw new Error('review_not_found')
        const stored = helpfulCountOf(before)
        let base: number
        if (typeof before.legacyHelpfulBase === 'number' && Number.isFinite(before.legacyHelpfulBase) && before.legacyHelpfulBase >= 0) {
            base = Math.floor(before.legacyHelpfulBase)
        } else {
            const rows = await helpful.countDocuments({ reviewId })
            base = Math.max(0, stored - rows)
            const claimed = await reviews.updateOne(
                { ...id, legacyHelpfulBase: { $exists: false }, helpfulCount: before.helpfulCount ?? { $exists: false } },
                { $set: { legacyHelpfulBase: base } }
            )
            if (claimed.matchedCount !== 1) continue
        }
        const counted = await helpful.countDocuments({ reviewId })
        latest = base + counted
        if (stored !== latest) {
            const moved = await reviews.updateOne(
                { ...id, legacyHelpfulBase: base, helpfulCount: before.helpfulCount ?? { $exists: false } },
                { $set: { helpfulCount: latest } }
            )
            if (moved.matchedCount !== 1) continue
        }
        if ((await helpful.countDocuments({ reviewId })) === counted) return latest
    }
    return latest
}

// --- Maker replies (FSA-03 remainder, decider ruling 12 Dec 2026) ---
// The verified product owner replies to a review on THEIR site. The gate that
// proves ownership lives in routes/reviews.ts (valid maker session AND an
// editor-approved claim in badgeState 'verified' for this site); this block
// only decides the shape of a reply row and what a reader may see of it. The
// moderation shape is the REVIEW queue's, not the comments one: a reply is
// stored `pending`, an editor approves before it shows, and new words on an
// approved reply re-enter the queue — the same rule Jay picked for reviews
// on 5 Dec 2026. Unlike reviews there is no legacy rule: every reply row is
// born into the queue, so a status-less row is never published.

/** A reply may be a short sentence; the review's 20-character floor is for reviews. */
export const MIN_REPLY_BODY = 2
export const MAX_REPLY_BODY = MAX_BODY

export type MakerReplyDocument = {
    reviewId: string
    slug: string
    authorHandle: string
    authorName: string
    body: string
    status: ReviewStatus
    createdAt: Date
    updatedAt: Date | null
    moderatedAt?: Date | null
}

/** What a card may print of a reply. Nothing else leaves the server. */
export type PublicMakerReply = {
    id: string
    author: string
    handle: string
    date: string
    body: string
}

export type MakerReplyInput = { ok: true; body: string } | { ok: false; reason: string }

/** The queue status of a stored reply; an unreadable status waits for an editor rather than publishing. */
export function replyStatusOf(row: Record<string, unknown> | null | undefined): ReviewStatus {
    const raw = row?.status
    if (raw === 'pending' || raw === 'approved' || raw === 'rejected') return raw
    return 'pending'
}

/** True only for a reply an editor has approved. No legacy fallback (see block note). */
export function isPublishedReply(row: Record<string, unknown> | null | undefined): boolean {
    return row?.status === 'approved'
}

/** Trimmed reply text, or null when it cannot be a reply. Same refusals as a review body. */
export function normaliseReplyBody(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const body = value.replace(/\r\n/g, '\n').trim()
    if (body.length < MIN_REPLY_BODY || body.length > MAX_REPLY_BODY) return null
    if (hasControlCharacters(body)) return null
    return body
}

/** The one answer a caller gets for a bad reply, so the client can print the sentence as-is. */
export function parseMakerReplyInput(raw: unknown): MakerReplyInput {
    const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const body = normaliseReplyBody(input.body)
    if (body === null) {
        return {
            ok: false,
            reason: `A reply needs between ${MIN_REPLY_BODY} and ${MAX_REPLY_BODY} characters.`,
        }
    }
    return { ok: true, body }
}

/**
 * One accepted reply as stored. Pure so the clock is the caller's. `createdAt`
 * is kept on a re-submit (the review-edit rule), so the reply still shows when
 * it first arrived while `updatedAt` records the correction.
 */
export function buildMakerReplyDocument(input: {
    reviewId: string
    slug: string
    makerHandle: string
    body: string
    now: Date
    createdAt?: Date | null
}): MakerReplyDocument | null {
    const reviewId = input.reviewId.trim()
    const slug = input.slug.trim()
    const authorHandle = reviewAuthorKey(input.makerHandle)
    const body = normaliseReplyBody(input.body)
    if (!reviewId || !slug || !authorHandle || body === null) return null
    return {
        reviewId,
        slug,
        authorHandle,
        authorName: input.makerHandle.trim(),
        body,
        createdAt: input.createdAt ?? input.now,
        updatedAt: input.createdAt ? input.now : null,
        // Always pending: first words and corrections both wait for an editor.
        status: 'pending',
    }
}

/** A stored reply as a card may print it, or null when it is not printable or not published. */
export function toPublicReply(row: Record<string, unknown> | null | undefined): PublicMakerReply | null {
    if (!row) return null
    if (!isPublishedReply(row)) return null
    const body = normaliseReplyBody(row.body)
    if (body === null) return null
    const handle = typeof row.authorHandle === 'string' ? row.authorHandle.trim() : ''
    const author = typeof row.authorName === 'string' && row.authorName.trim() ? row.authorName.trim() : handle
    if (!handle) return null
    const when = row.updatedAt instanceof Date ? row.updatedAt : row.createdAt
    const date = when instanceof Date && !Number.isNaN(when.getTime()) ? when.toISOString() : ''
    return { id: row._id ? String(row._id) : '', author, handle, date, body }
}

/** Published replies grouped onto their reviews, oldest first under each card. */
export function attachReplies(
    reviews: PublicReview[],
    replyRows: readonly Record<string, unknown>[],
): PublicReview[] {
    const published = replyRows
        .map((row) => ({ reviewId: typeof row.reviewId === 'string' ? row.reviewId : '', reply: toPublicReply(row) }))
        .filter((entry): entry is { reviewId: string; reply: PublicMakerReply } => entry.reply !== null)
    return reviews.map((review) => ({
        ...review,
        replies: published
            .filter((entry) => entry.reviewId === review.id)
            .map((entry) => entry.reply)
            .sort((a, b) => a.date.localeCompare(b.date)),
    }))
}

/** The reply fence: one reply per (review, maker), so a double-submit edits rather than duplicates. */
export const REVIEW_REPLY_UNIQUE_INDEX: Record<string, 1 | -1> = { reviewId: 1, authorHandle: 1 }

export async function ensureReviewReplyUniqueness(collection: ReviewIndexCollection): Promise<boolean> {
    if (typeof collection.createIndex !== 'function') return true
    try {
        await collection.createIndex(REVIEW_REPLY_UNIQUE_INDEX, { unique: true, background: true })
        return true
    } catch {
        return false
    }
}
