/**
 * Local driver double; no sockets, DNS, credentials or database use.
 * Run in a fresh process so route-suite module mocks cannot replace the module
 * under test or lead to cross-test pollution.
 */
import assert from 'node:assert/strict'
import { MongoClient, type Db } from 'mongodb'
import { connectMongo, closeMongo, getDb, checkMongoHealth, missingIndexes } from '../../utils/mongo'

function gate() {
    let release!: () => void
    const promise = new Promise<void>(resolve => { release = resolve })
    return { promise, release }
}

const tick = () => new Promise<void>(resolve => setImmediate(resolve))
const connectGate = gate()
const closeGate = gate()
const pingGate = gate()
const indexGate = gate()
const clients: MongoClient[] = []
const closed: MongoClient[] = []
const events: string[] = []
const scenario = process.argv[2]
let failPing = scenario === 'ping-failure'
let failConnect = scenario === 'connect-failure'
let failIndex = scenario === 'index-warning' || scenario === 'index-retry'
let holdIndexes = scenario === 'concurrent'
const builtIndexes = new Map<string, Array<Record<string, unknown>>>()

MongoClient.prototype.connect = async function () {
    clients.push(this)
    const n = clients.length
    events.push(`connect:${n}`)
    if (failConnect) { failConnect = false; throw new Error('fixture connect failure') }
    if ((scenario === 'concurrent' || scenario === 'close-pending') && n === 1) {
        await connectGate.promise
    }
    return this
}
MongoClient.prototype.db = function () {
    return {
        admin: () => ({
            ping: async () => {
                if (failPing) { failPing = false; throw new Error('fixture ping failure') }
                if (scenario === 'concurrent') await pingGate.promise
            }
        }),
        collection: (name: string) => {
            const built = builtIndexes.get(name) ?? []
            builtIndexes.set(name, built)
            return {
                createIndex: async (keys: Record<string, 1 | -1>, options: Record<string, unknown> = {}) => {
                    events.push(`index:${name}`)
                    if (holdIndexes) { holdIndexes = false; await indexGate.promise }
                    if (failIndex && name === 'waitlist') {
                        failIndex = false
                        throw new Error('fixture index warning')
                    }
                    const wrongShape = scenario === 'index-shape' && ((name === 'waitlist' && keys.email === 1) || (name === 'launch_votes' && keys.inboxHash === 1))
                    built.push({
                        name: String(options.name ?? `${Object.keys(keys).join('_')}_1`),
                        key: { ...keys },
                        unique: wrongShape && name === 'waitlist' ? false : options.unique === true,
                        ...(options.partialFilterExpression ? { partialFilterExpression: wrongShape && name === 'launch_votes' ? { wrong: true } : options.partialFilterExpression } : {}),
                    })
                    return 'fixture-index'
                },
                indexes: async () => built.map((index) => ({ ...index })),
                dropIndex: async (indexName: string) => {
                    const at = built.findIndex((index) => index.name === indexName)
                    if (at >= 0) built.splice(at, 1)
                },
            }
        }
    } as unknown as Db
}
MongoClient.prototype.close = async function () {
    const n = clients.indexOf(this) + 1
    events.push(`close-start:${n}`)
    if (scenario === 'close-ready' && n === 1) await closeGate.promise
    closed.push(this)
    events.push(`close-end:${n}`)
}

const connect = () => connectMongo('mongodb://127.0.0.1:27017', 'lifecycle_fixture')

if (scenario === 'concurrent') {
    const first = connect()
    const second = connect()
    // Attach rejection handlers synchronously even on a broken baseline.
    void first.catch(() => {})
    void second.catch(() => {})
    await tick()
    assert.equal(clients.length, 1, 'simultaneous callers must share one driver connection')
    assert.throws(getDb, /not connected/)
    connectGate.release()
    await tick()
    assert.throws(getDb, /not connected/, 'driver connected but ping is unfinished')
    pingGate.release()
    await tick()
    assert.throws(getDb, /not connected/, 'index initialization is unfinished')
    indexGate.release()
    const [a, b] = await Promise.all([first, second])
    assert.equal(a.client, b.client)
    assert.equal(a.db, b.db)
    assert.equal(a.db, getDb())
    assert.equal(clients.length, 1)
    assert.equal(events.filter(event => event === 'index:waitlist').length, 1)
    assert.equal((await connect()).client, a.client)
    await closeMongo()
    assert.equal(closed.length, 1)
    assert.throws(getDb, /not connected/)
} else if (scenario === 'connect-failure' || scenario === 'ping-failure') {
    const failure = scenario === 'connect-failure' ? /fixture connect failure/ : /fixture ping failure/
    await assert.rejects(connect(), failure)
    assert.throws(getDb, /not connected/)
    assert.equal(clients.length, 1)
    assert.deepEqual(closed, clients, 'failed connection is retired')
    const next = await connect()
    assert.equal(clients.length, 2)
    assert.equal(next.client, clients[1])
    assert.equal(next.db, getDb())
    await closeMongo()
    assert.deepEqual(closed, clients, 'each opened/failed client is closed once')
} else if (scenario === 'close-pending') {
    const first = connect()
    const firstSettlement = first.then(() => 'ready', () => 'retired')
    const closing = closeMongo()
    const second = connect()
    void second.catch(() => {})
    await tick()
    assert.equal(clients.length, 1, 'new connection waits for pending close')
    assert.throws(getDb, /not connected/)
    connectGate.release()
    assert.equal(await firstSettlement, 'retired', 'old promise must not publish after close')
    await closing
    const next = await second
    assert.equal(next.client, clients[1])
    assert.ok(events.indexOf('close-end:1') < events.indexOf('connect:2'))
    assert.deepEqual(closed, [clients[0]])
    await closeMongo()
    assert.deepEqual(closed, clients)
} else if (scenario === 'close-ready') {
    const first = await connect()
    const closing = closeMongo()
    const alsoClosing = closeMongo()
    const second = connect()
    void second.catch(() => {})
    await tick()
    assert.equal(clients.length, 1)
    assert.throws(getDb, /not connected/, 'a closing connection cannot be reused')
    assert.equal(events.filter(event => event === 'close-start:1').length, 1)
    closeGate.release()
    await Promise.all([closing, alsoClosing])
    const next = await second
    assert.notEqual(next.client, first.client)
    assert.equal(next.client, clients[1])
    assert.ok(events.indexOf('close-end:1') < events.indexOf('connect:2'))
    await closeMongo()
    assert.deepEqual(closed, clients)
} else if (scenario === 'index-retry') {
    const connection = await connect()
    assert.equal(connection.db, getDb(), 'a required-index failure never blocks the reader connection')
    assert.equal(missingIndexes().length, 1)
    assert.ok(events.includes('index:newsletter_sends'), 'the first failure does not skip later indexes')
    assert.equal(await checkMongoHealth(), false)
    await checkMongoHealth()
    assert.equal(events.filter(event => event === 'index:waitlist').length, 1, 'no retry inside one minute')
    const clock = Date.now
    Date.now = () => clock() + 61_000
    try {
        assert.equal(await checkMongoHealth(), true, 'the minute-limited retry restores the fence')
    } finally {
        Date.now = clock
    }
    assert.equal(events.filter(event => event === 'index:waitlist').length, 2)
    assert.deepEqual(missingIndexes(), [])
    await closeMongo()
} else if (scenario === 'index-shape') {
    await connect()
    assert.equal(missingIndexes().length, 2, 'the real unique and partial definitions are checked, not names')
    assert.equal(await checkMongoHealth(), false)
    await closeMongo()
} else if (scenario === 'index-warning') {
    const connection = await connect()
    assert.equal(connection.db, getDb(), 'index warnings remain nonfatal')
    await closeMongo()
    assert.equal(closed.length, 1)
} else {
    throw new Error('Unknown probe scenario')
}
