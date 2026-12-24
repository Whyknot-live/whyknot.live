/**
 * Hand-picked entries for the library: put one in, take one out.
 *
 * An entry is a `site_scans` row an editor has already read, with a real score from our own
 * checker, a credit to the maker and, when we may show one, our own picture. A site the checker
 * cannot score is not added: every page prints the score, and a made-up one is never an option.
 *
 * Taking an entry out leaves only its host and `removed: true`. Without that mark, the next
 * visitor who scans the address would put the site back.
 */
import { z } from 'zod'
import type { ScreenerAuditResult } from './screener'
import { SITE_PICTURES_COLLECTION, SITE_SCANS_COLLECTION, buildSiteScanDocument } from './sites'

export const libraryEntrySchema = z
    .object({
        slug: z.string().regex(/^[a-z0-9][a-z0-9.-]*$/),
        url: z.string().url().regex(/^https:\/\//),
        name: z.string().min(1),
        tagline: z.string().min(1),
        editorNote: z.string().min(1).optional(),
        goodToKnow: z.string().min(1).optional(),
        credit: z.string().min(1),
        category: z.string().min(1),
        picture: z.string().regex(/^[a-z0-9.-]+\.jpg$/).optional(),
        pictureTakenAt: z.coerce.date().optional(),
    })
    .strict()
    .refine((entry) => !entry.picture === !entry.pictureTakenAt, { message: 'a picture needs its day, and a day its picture' })

export type LibraryEntry = z.infer<typeof libraryEntrySchema>

export interface LibraryDb {
    collection(name: string): {
        findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
        updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options: { upsert: true }): Promise<unknown>
        replaceOne(filter: Record<string, unknown>, doc: Record<string, unknown>, options: { upsert: true }): Promise<unknown>
        deleteOne(filter: Record<string, unknown>): Promise<unknown>
    }
}

/** The import writes only to a database on this machine. Going live is a separate decision. */
export function isLocalDatabase(uri: string): boolean {
    const hosts = /^mongodb:\/\/(?:[^@/]*@)?([^/?]+)/.exec(uri)?.[1]?.split(',') ?? []
    return hosts.length > 0 && hosts.every((host) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host))
}

export async function isRemoved(db: LibraryDb, slug: string): Promise<boolean> {
    return (await db.collection(SITE_SCANS_COLLECTION).findOne({ host: slug }))?.removed === true
}

export async function addLibraryEntry(
    db: LibraryDb,
    entry: LibraryEntry,
    audit: ScreenerAuditResult,
    jpeg: string | null,
    now: Date,
): Promise<void> {
    const host = entry.slug
    if (await isRemoved(db, host)) throw new Error(`${host} was taken out at its owner's request`)
    const scan = buildSiteScanDocument(audit, now)
    // The picture goes first, so a listed entry never points at a picture that is not there.
    if (jpeg) await db.collection(SITE_PICTURES_COLLECTION).replaceOne({ host }, { host, jpeg }, { upsert: true })
    await db.collection(SITE_SCANS_COLLECTION).updateOne(
        { host },
        {
            $set: {
                slug: host,
                url: entry.url,
                name: entry.name,
                tagline: entry.tagline,
                editorNote: entry.editorNote ?? null,
                goodToKnow: entry.goodToKnow ?? null,
                credit: entry.credit,
                category: entry.category,
                // The detector guesses from words in the page and is sometimes wrong, so an entry an
                // editor signs carries no technology list, and never the site's own share image.
                stack: [],
                screenshot: null,
                pictureTakenAt: jpeg ? entry.pictureTakenAt : null,
                score: scan.score,
                performance: scan.performance,
                accessibility: scan.accessibility,
                seo: scan.seo,
                bestPractices: scan.bestPractices,
                scanId: scan.scanId,
                scannedAt: now,
                reviewed: true,
                reviewedAt: now,
            },
            $setOnInsert: { verified: false, createdAt: now, addedAt: now },
        },
        { upsert: true },
    )
}

/** Both spellings of a host are blocked, or a scan of the other one would list the site again. */
export function removalHosts(slug: string): string[] {
    return slug.startsWith('www.') ? [slug, slug.slice(4)] : [slug, `www.${slug}`]
}

export async function removeLibraryEntry(db: LibraryDb, slug: string, now: Date): Promise<void> {
    for (const host of removalHosts(slug)) {
        await db.collection(SITE_SCANS_COLLECTION).replaceOne({ host }, { host, removed: true, removedAt: now }, { upsert: true })
        await db.collection(SITE_PICTURES_COLLECTION).deleteOne({ host })
    }
}
