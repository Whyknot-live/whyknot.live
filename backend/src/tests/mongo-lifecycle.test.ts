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
