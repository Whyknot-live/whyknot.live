import { describe, it } from 'bun:test'
import assert from 'node:assert'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
// The built file when there is a build; Astro copies public/ into dist/ unchanged.
const built = join(root, 'dist/robots.txt')
const robots = readFileSync(existsSync(built) ? built : join(root, 'public/robots.txt'), 'utf8')
const rules = robots.split('\n').map((line) => line.replace(/#.*/, '').trim()).filter(Boolean)
const values = (field: string) =>
    rules.filter((r) => r.toLowerCase().startsWith(`${field}:`)).map((r) => r.slice(field.length + 1).trim())

describe('robots.txt', () => {
    it('has one group, for everyone, so no crawler escapes its rules', () => {
        assert.deepStrictEqual(values('user-agent'), ['*'])
    })

    it('keeps search closed and leaves the public pages open, AI training included', () => {
        assert.ok(values('disallow').includes('/search'))
        assert.ok(!values('disallow').includes('/'))
        assert.match(values('content-signal').join(), /ai-train=yes/)
    })

    it('blocks the private pages, without catching public ones that start the same way', () => {
        const blocked = (path: string) =>
            values('disallow').some((rule) => !/[*$]/.test(rule) && path.startsWith(rule))
        for (const path of ['/account/signin/', '/edit/?slug=a', '/launch-status/', '/screener/report/abc/', '/search/?q=a'])
            assert.ok(blocked(path), path)
        for (const path of ['/', '/editors-picks/', '/screener/', '/launches/', '/sites/a/'])
            assert.ok(!blocked(path), path)
    })
})
