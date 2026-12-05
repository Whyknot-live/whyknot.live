import pathlib

p = pathlib.Path('/Users/jay/.local/state/agent-worktrees/whyknotlive/l30-20261205/backend/src/tests/comments.test.ts')
s = p.read_text()

old = """interface FakeOptions {
    launches?: Row[]
    comments?: Row[]
    /** The negative control: any database access throws, so a route that touched the store fails. */
    throwOnUse?: boolean
}

function fakeDb(options: FakeOptions = {}) {
    const launches = options.launches ?? []
    const rows = options.comments ?? []

    function collection(name: string): CommentsCollection {
        if (options.throwOnUse) throw new Error('the database must not be touched')

        if (name === 'submissions') {
            return makeCollection({
                findOne: async (filter) =>
                    launches.find(
                        (row) =>
                            row.slug === filter.slug &&
                            (filter.status === undefined || row.status === filter.status)
                    ) ?? null,
            })
        }
"""
new = """interface FakeOptions {
    launches?: Row[]
    comments?: Row[]
    /** The negative control: any database access throws, so a route that touched the store fails. */
    throwOnUse?: boolean
    /** The other negative control: the count cannot move, so the comment must not stay. */
    failIncrement?: boolean
}

function fakeDb(options: FakeOptions = {}) {
    const launches = options.launches ?? []
    const rows = options.comments ?? []
    /** Every count the route moved, and every sort it asked for, so a test reads what it did. */
    const increments: Array<{ slug: unknown; update: Row }> = []
    const sorts: Row[] = []

    function collection(name: string): CommentsCollection {
        if (options.throwOnUse) throw new Error('the database must not be touched')

        if (name === 'submissions') {
            return makeCollection({
                findOne: async (filter) =>
                    launches.find(
                        (row) =>
                            row.slug === filter.slug &&
                            (filter.status === undefined || row.status === filter.status)
                    ) ?? null,
                updateOne: async (filter, update) => {
                    if (options.failIncrement) throw new Error('the count could not move')
                    increments.push({ slug: filter.slug, update })
                    return { modifiedCount: 1 }
                },
            })
        }
"""
assert old in s
s = s.replace(old, new, 1)

old = """                find: (filter) => ({
                    sort: () => ({
                        limit: (count: number) => ({
                            toArray: async () =>
                                rows
                                    .filter((row) => filter.slug === undefined || row.slug === filter.slug)
                                    .slice(0, count),
                        }),
                    }),
                }),
            })
        }

        throw new Error(`unexpected collection ${name}`)
    }

    return { db: { collection } as CommentsDb, launches, rows }
}"""
new = """                deleteOne: async (filter) => {
                    const index = rows.findIndex((row) => row.commentId === filter.commentId)
                    if (index >= 0) rows.splice(index, 1)
                    return { deletedCount: index >= 0 ? 1 : 0 }
                },
                find: (filter) => ({
                    sort: (order) => {
                        sorts.push(order)
                        return {
                            limit: (count: number) => ({
                                toArray: async () =>
                                    rows
                                        .filter(
                                            (row) => filter.slug === undefined || row.slug === filter.slug
                                        )
                                        .slice(0, count),
                            }),
                        }
                    },
                }),
            })
        }

        throw new Error(`unexpected collection ${name}`)
    }

    return { db: { collection } as CommentsDb, launches, rows, increments, sorts }
}"""
assert old in s
s = s.replace(old, new, 1)

old = """    it('accepts a reply to a top-level comment', async () => {"""
new = """    it('moves the board count in the same request that stores the comment', async () => {
        const { db, increments } = fakeDb({ launches: [launch()] })
        const response = await post(routerFor(db), 'quiet-mail', { body: 'How does the digest work?' })
        assert.strictEqual(response.status, 200)
        assert.deepStrictEqual(increments, [
            { slug: 'quiet-mail', update: { $inc: { comments: 1 } } },
        ])
    })

    it('takes the comment back when the count cannot move', async () => {
        // Negative control: a comment the board never counts is one a reader cannot find, so the
        // answer has to be a failure and the row has to be gone - not a 200 over a lost comment.
        const { db, rows, increments } = fakeDb({ launches: [launch()], failIncrement: true })
        const response = await post(routerFor(db), 'quiet-mail', { body: 'How does the digest work?' })
        assert.strictEqual(response.status, 500)
        assert.strictEqual(rows.length, 0)
        assert.strictEqual(increments.length, 0)
    })

    it('accepts a reply to a top-level comment', async () => {"""
assert old in s
s = s.replace(old, new, 1)

old = """    it('answers an empty thread for a launch with no comments', async () => {"""
new = """    it('reads the newest window, not the oldest', async () => {
        // Sorted the other way, a launch past the page size would never show a new comment again.
        const { db, sorts } = fakeDb({ launches: [launch()] })
        await routerFor(db).request('/launches/quiet-mail/comments')
        assert.deepStrictEqual(sorts, [{ createdAt: -1 }])
    })

    it('answers an empty thread for a launch with no comments', async () => {"""
assert old in s
s = s.replace(old, new, 1)

p.write_text(s)
print('tests patched')
