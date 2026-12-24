#!/usr/bin/env bun
/**
 * Fill the library from a folder, or take one entry out. Only shows what it would do unless
 * `--apply` is given, and only ever writes to a database on this machine.
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27017 bun src/scripts/library.ts --db whyknot_test --from <folder> [--apply]
 *   MONGODB_URI=mongodb://127.0.0.1:27017 bun src/scripts/library.ts --db whyknot_test --remove <slug> [--apply]
 *
 * The folder holds `entries.json` (utils/library.ts) and `pictures/`. Each run asks our own
 * checker for fresh scores, so running it again updates the entries and never doubles them.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { MongoClient } from 'mongodb'
import { z } from 'zod'
import { addLibraryEntry, isLocalDatabase, isRemoved, libraryEntrySchema, removeLibraryEntry, type LibraryDb } from '../utils/library'
import { runScreenerAudit } from '../utils/screener'
import { SITE_SCANS_COLLECTION } from '../utils/sites'

const { values } = parseArgs({
    options: { from: { type: 'string' }, remove: { type: 'string' }, db: { type: 'string' }, apply: { type: 'boolean', default: false } },
})
const uri = process.env.MONGODB_URI ?? ''

function stop(message: string): never {
    console.error(message)
    process.exit(2)
}

if (!values.db || !values.from === !values.remove) stop('Give --db, and one of --from <folder> or --remove <slug>.')
if (!isLocalDatabase(uri)) stop('MONGODB_URI is not a database on this machine. Nothing was done.')

const client = await new MongoClient(uri).connect()
const database = client.db(values.db)
const db = database as unknown as LibraryDb
const mode = values.apply ? '' : ' (dry run, nothing written)'
let failed = 0

if (values.remove) {
    const row = await database.collection(SITE_SCANS_COLLECTION).findOne({ host: values.remove })
    if (!row || row.removed) {
        console.log(`${values.remove}: not in the library`)
        failed = 1
    } else {
        if (values.apply) await removeLibraryEntry(db, values.remove, new Date())
        console.log(`${values.remove}: taken out, and a new scan cannot bring it back${mode}`)
    }
} else if (values.from) {
    const folder = values.from
    const entries = z.array(libraryEntrySchema).parse(JSON.parse(readFileSync(path.join(folder, 'entries.json'), 'utf8')))
    // Every picture is read before the first write, so a missing file stops the run, not half of it.
    const pictures = entries.map((entry) =>
        entry.picture ? readFileSync(path.join(folder, 'pictures', entry.picture)).toString('base64') : null)
    if (values.apply) await database.collection(SITE_SCANS_COLLECTION).createIndex({ host: 1 }, { unique: true })
    const audits = await Promise.all(entries.map((entry) => runScreenerAudit(entry.url).catch((err: unknown) => err as Error)))
    for (const [index, entry] of entries.entries()) {
        const audit = audits[index]
        if (await isRemoved(db, entry.slug)) {
            console.log(`${entry.slug}: left out, its owner asked us to take it down`)
        } else if (audit instanceof Error) {
            failed += 1
            console.log(`${entry.slug}: NOT ADDED, the checker could not score it (${audit.message})`)
        } else {
            if (values.apply) await addLibraryEntry(db, entry, audit, pictures[index], new Date())
            console.log(`${entry.slug}: score ${audit.scores.overall}, ${pictures[index] ? 'picture' : 'no picture'}${mode}`)
        }
    }
    console.log(`${entries.length} entries, ${failed} not scored${mode}`)
}
await client.close()
process.exit(failed ? 1 : 0)
