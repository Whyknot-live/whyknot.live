import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const probe = fileURLToPath(new URL('./fixtures/mongo-lifecycle-probe.ts', import.meta.url))

describe('MongoDB connection lifecycle over a local driver double', () => {
    for (const scenario of ['concurrent', 'connect-failure', 'ping-failure', 'close-pending', 'close-ready', 'index-warning', 'index-retry', 'index-shape'] as const) {
        const title = scenario === 'index-retry'
            ? 'one missing fence keeps readers up and retries only after a minute'
            : scenario === 'index-shape'
                ? 'wrong unique or partial definitions degrade health even when index names exist'
                : scenario
        it(title, () => {
            const child = spawnSync(process.execPath, ['run', probe, scenario], {
                encoding: 'utf8',
                timeout: 5000,
            })
            assert.equal(child.status, 0, `${child.error ?? ''}\n${child.stderr}\n${child.stdout}`)
        })
    }
})
