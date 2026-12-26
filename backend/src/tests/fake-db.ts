/** An in-memory stand-in for the driver: the filters, updates and unique keys our routes lean on. */
type Row = Record<string, unknown>

const time = (value: unknown) => (value instanceof Date ? value.getTime() : value)

function matches(row: Row, filter: Row): boolean {
    return Object.entries(filter).every(([key, want]) => {
        if (key === '$or') return (want as Row[]).some((branch) => matches(row, branch))
        const have = time(row[key]) as number
        if (want === null || typeof want !== 'object' || want instanceof Date) return have === time(want) || (want === null && have === undefined)
        return Object.entries(want).every(([op, raw]) => {
            const value = time(raw) as number
            if (op === '$exists') return (row[key] !== undefined) === raw
            if (op === '$in') return (raw as unknown[]).includes(row[key])
            if (op === '$ne') return have !== value
            if (have === undefined) return false
            if (op === '$lt') return have < value
            if (op === '$lte') return have <= value
            if (op === '$gt') return have > value
            if (op === '$gte') return have >= value
            if (op === '$regex') return new RegExp(raw as string, String((want as Row).$options ?? '')).test(String(row[key] ?? ''))
            if (op === '$options') return true
            throw new Error(`fake-db has no ${op}`)
        })
    })
}

export function fakeDb(stores: Record<string, Row[]> = {}) {
    const unique: Record<string, string[][]> = {}
    let ids = 0
    const collection = (name: string) => {
        const rows = (stores[name] ??= [])
        const keys = (unique[name] ??= [['_id']])
        const add = (doc: Row) => {
            const row = { _id: `id${(ids += 1)}`, ...doc }
            for (const fields of keys) {
                if (rows.some((other) => fields.every((f) => other[f] !== undefined && time(other[f]) === time((row as Row)[f])))) {
                    throw Object.assign(new Error(`duplicate key ${name}.${fields.join('+')}`), { code: 11000 })
                }
            }
            rows.push(row)
        }
        const change = (row: Row, update: Row) => {
            Object.assign(row, update.$set)
            for (const [k, by] of Object.entries((update.$inc ?? {}) as Record<string, number>)) row[k] = Number(row[k] ?? 0) + by
            for (const k of Object.keys((update.$unset ?? {}) as Row)) delete row[k]
        }
        const find = (filter: Row = {}) => {
            let found = rows.filter((row) => matches(row, filter))
            const cursor = {
                sort: (by: Record<string, number>) => {
                    const order = Object.entries(by)
                    found = [...found].sort((a, b) => {
                        for (const [k, dir] of order) {
                            const [x, y] = [time(a[k]) as number, time(b[k]) as number]
                            if (x !== y) return x < y ? -dir : dir
                        }
                        return 0
                    })
                    return cursor
                },
                limit: (n: number) => ((found = found.slice(0, n)), cursor),
                project: () => cursor,
                toArray: async () => found.map((row) => ({ ...row })),
            }
            return cursor
        }
        return {
            createIndex: async (spec: Row, options?: { unique?: boolean }) => {
                if (options?.unique) keys.push(Object.keys(spec))
            },
            find,
            findOne: async (filter: Row, options?: { sort?: Record<string, number> }) =>
                (await (options?.sort ? find(filter).sort(options.sort) : find(filter)).toArray())[0] ?? null,
            countDocuments: async (filter: Row = {}) => rows.filter((row) => matches(row, filter)).length,
            insertOne: async (doc: Row) => {
                await Promise.resolve()
                add(doc)
                return { insertedId: ids }
            },
            deleteOne: async (filter: Row) => {
                const at = rows.findIndex((row) => matches(row, filter))
                if (at >= 0) rows.splice(at, 1)
                return { deletedCount: at >= 0 ? 1 : 0 }
            },
            updateOne: async (filter: Row, update: Row, options?: { upsert?: boolean }) => {
                await Promise.resolve()
                const row = rows.find((one) => matches(one, filter))
                if (row) change(row, update)
                else if (options?.upsert) {
                    const plain = Object.entries(filter).filter(([, v]) => v === null || typeof v !== 'object' || v instanceof Date)
                    const doc: Row = { ...Object.fromEntries(plain), ...(update.$setOnInsert as Row) }
                    change(doc, update)
                    add(doc)
                }
                return { matchedCount: row ? 1 : 0, modifiedCount: row ? 1 : 0 }
            },
        }
    }
    return { stores, collection }
}
