import { describe, it } from 'node:test'
import assert from 'node:assert'
import { addLibraryEntry, isLocalDatabase, libraryEntrySchema, removeLibraryEntry, type LibraryDb } from '../utils/library'
import { siteScanUpsert, buildSiteScanDocument, toPublicSite } from '../utils/sites'
import { createSitesRouter, type SitesDb } from '../routes/sites'
import type { ScreenerAuditResult } from '../utils/screener'

const NOW = new Date('2026-12-24T00:00:00.000Z')
const audit = {
    url: 'https://good.example',
    domain: 'good.example',
    scanId: 'scan_1',
    scores: { overall: 77, performance: 70, accessibility: 80, bestPractices: 75, seo: 85 },
    meta: { title: 'Page title', description: 'Page words', ogImage: 'https://good.example/og.png' },
    techStack: [{ name: 'Remix', category: 'framework', confidence: 50 }],
} as unknown as ScreenerAuditResult
const entry = libraryEntrySchema.parse({
    slug: 'good.example', url: 'https://good.example/', name: 'Good', tagline: 'Worth a visit.', credit: 'Ada',
    category: 'Tools', goodToKnow: 'It flashes.', picture: 'good.jpg', pictureTakenAt: '2026-12-24',
})
const jpeg = Buffer.from('picture bytes').toString('base64')

function memory() {
    const rows = new Map<string, Map<string, Record<string, unknown>>>()
    const db = {
        collection(name: string) {
            if (!rows.has(name)) rows.set(name, new Map())
            const table = rows.get(name)!
            return {
                findOne: async ({ host }: { host: string }) => table.get(host) ?? null,
                updateOne: async ({ host }: { host: string }, update: Record<string, Record<string, unknown>>) => {
                    table.set(host, { ...(table.get(host) ?? { host, ...update.$setOnInsert }), ...update.$set })
                },
                replaceOne: async ({ host }: { host: string }, doc: Record<string, unknown>) => void table.set(host, doc),
                deleteOne: async ({ host }: { host: string }) => void table.delete(host),
            }
        },
    }
    return { db: db as unknown as LibraryDb, router: createSitesRouter({ db: async () => db as unknown as SitesDb }) }
}

describe('hand-picked library entries', () => {
    it('lists the editor\'s words with the checker\'s score, and serves our picture', async () => {
        const { db, router } = memory()
        await addLibraryEntry(db, entry, audit, jpeg, NOW)
        const { site } = (await (await router.request('/sites/good.example')).json()) as { site: Record<string, unknown> }
        assert.deepStrictEqual(
            [site.name, site.tagline, site.credit, site.goodToKnow, site.score, site.reviewed, site.verified],
            ['Good', 'Worth a visit.', 'Ada', 'It flashes.', 77, true, false],
        )
        assert.deepStrictEqual([site.stack, site.screenshot], [[], null], 'no guessed technology, no borrowed share image')
        const picture = await router.request('/sites/good.example/picture')
        assert.strictEqual(picture.headers.get('content-type'), 'image/jpeg')
        assert.strictEqual(await picture.text(), 'picture bytes')
    })

    it('keeps the day a site was added when the import runs again', async () => {
        const { db, router } = memory()
        await addLibraryEntry(db, entry, audit, jpeg, NOW)
        await addLibraryEntry(db, entry, audit, jpeg, new Date('2027-01-24T00:00:00.000Z'))
        const { site } = (await (await router.request('/sites/good.example')).json()) as { site: Record<string, unknown> }
        assert.strictEqual(site.addedAt, NOW.toISOString())
        assert.strictEqual(site.scannedAt, '2027-01-24T00:00:00.000Z')
    })

    it('takes an entry and its picture out, and nothing puts it back', async () => {
        const { db, router } = memory()
        await addLibraryEntry(db, entry, audit, jpeg, NOW)
        await removeLibraryEntry(db, 'good.example', NOW)
        assert.strictEqual((await router.request('/sites/good.example')).status, 404)
        assert.strictEqual((await router.request('/sites/good.example/picture')).status, 404)
        assert.deepStrictEqual(await db.collection('site_scans').findOne({ host: 'good.example' }), { host: 'good.example', removed: true, removedAt: NOW })
        assert.strictEqual((await db.collection('site_scans').findOne({ host: 'www.good.example' }))?.removed, true)
        await assert.rejects(addLibraryEntry(db, entry, audit, jpeg, NOW), /owner's request/)
        assert.deepStrictEqual(siteScanUpsert(buildSiteScanDocument(audit, NOW)).filter.removed, { $ne: true }, 'a scan skips the row')
        assert.strictEqual(toPublicSite({ slug: 'a', name: 'a', url: 'https://a.example', removed: true }), null)
    })

    it('writes only to a database on this machine', () => {
        for (const uri of ['mongodb://127.0.0.1:27017', 'mongodb://localhost/x', 'mongodb://u:p@localhost:1/x']) assert.ok(isLocalDatabase(uri), uri)
        for (const uri of ['', 'mongodb+srv://a.mongodb.net', 'mongodb://db.example', 'mongodb://localhost,db.example', 'mongodb://localhost@db.example', 'mongodb://localhost.evil.example']) {
            assert.strictEqual(isLocalDatabase(uri), false, uri)
        }
    })
})
