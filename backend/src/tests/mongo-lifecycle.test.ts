import { pingWithinTimeout, MONGO_HEALTH_TIMEOUT_MS } from '../utils/mongo'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const probe = fileURLToPath(new URL('./fixtures/mongo-lifecycle-probe.ts', import.meta.url))

describe('MongoDB connection lifecycle over a local driver double', () => {
    for (const scenario of ['concurrent', 'connect-failure', 'ping-failure', 'close-pending', 'close-ready', 'index-warning'] as const) {
        it(scenario, () => {
            const child = spawnSync(process.execPath, ['run', probe, scenario], {
                encoding: 'utf8',
                timeout: 5000,
            })
            assert.equal(child.status, 0, `${child.error ?? ''}\n${child.stderr}\n${child.stdout}`)
        })
    }
})

// Joined from mongo-health.test.ts
// AUDIT-1213 SCR-45 timeout-shadow: the status page aborts /health at 10s,
// but checkMongoHealth awaited db.admin().ping() unbounded — with the
// driver's 60s serverSelectionTimeoutMS a hanging ping outlived the page
// abort, so the honest "unhealthy" branch was unreachable. The ping is now
// raced against MONGO_HEALTH_TIMEOUT_MS (5s < the page's 10s), proved here
// with a hanging fake.

describe('mongo health ping bound (SCR-45)', () => {
    it('bound is under the status page 10s abort', () => {
        assert.ok(MONGO_HEALTH_TIMEOUT_MS < 10000, `bound ${MONGO_HEALTH_TIMEOUT_MS}ms must leave the 10s page abort room to read unhealthy`)
    })

    it('a hanging ping answers false within the bound (the timeout-shadow control)', async () => {
        const hanging = () => new Promise<never>(() => {})
        const started = Date.now()
        assert.strictEqual(await pingWithinTimeout(hanging, 30), false)
        assert.ok(Date.now() - started < 2000, 'hanging ping must not outlive the bound')
    })

    it('a fast ping answers true', async () => {
        assert.strictEqual(await pingWithinTimeout(async () => undefined, 1000), true)
    })

    it('a rejecting ping answers false (negative control)', async () => {
        assert.strictEqual(await pingWithinTimeout(async () => { throw new Error('down') }, 1000), false)
    })
})
