import { describe, it } from 'bun:test'
import assert from 'node:assert'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
// The built file when there is a build; Astro copies public/ into dist/ unchanged.
const built = join(root, 'dist/robots.txt')
const robots = readFileSync(existsSync(built) ? built : join(root, 'public/robots.txt'), 'utf8')

type Group = { agents: string[]; rules: [string, string][] }
const groups: Group[] = []
for (const raw of robots.split('\n')) {
    const line = raw.replace(/#.*/, '').trim()
    const at = line.indexOf(':')
    if (at < 0) continue
    const field = line.slice(0, at).toLowerCase()
    const value = line.slice(at + 1).trim()
    const last = groups.at(-1)
    if (field === 'user-agent') {
        if (last && last.rules.length === 0) last.agents.push(value)
        else groups.push({ agents: [value], rules: [] })
    } else if (last) last.rules.push([field, value])
}
/** The group a crawler follows: its own name first, else everyone's. */
const groupFor = (name: string) =>
    groups.find((g) => g.agents.some((a) => a.toLowerCase() === name.toLowerCase())) ??
    (groups.find((g) => g.agents.includes('*')) as Group)
const values = (name: string, field: string) => groupFor(name).rules.filter(([f]) => f === field).map(([, v]) => v)

describe('robots.txt', () => {
    it('gives crawlers that collect for training nothing (owner, 26 Dec 2026)', () => {
        for (const bot of ['GPTBot', 'ClaudeBot', 'CCBot', 'Google-Extended', 'Applebot-Extended', 'meta-externalagent', 'Bytespider'])
            assert.deepStrictEqual(groupFor(bot).rules, [['disallow', '/']], bot)
        assert.match(values('anyone', 'content-signal').join(), /ai-train=no/)
    })

    it('keeps the public pages open to search and to AI that answers people', () => {
        for (const bot of ['Googlebot', 'OAI-SearchBot', 'PerplexityBot', 'Claude-SearchBot', 'anyone']) {
            assert.ok(values(bot, 'disallow').includes('/search'), bot)
            assert.ok(!values(bot, 'disallow').includes('/'), bot)
        }
        assert.match(values('anyone', 'content-signal').join(), /search=yes.*ai-input=yes/)
    })

    it('blocks the private pages, without catching public ones that start the same way', () => {
        const blocked = (path: string) =>
            values('anyone', 'disallow').some((rule) => !/[*$]/.test(rule) && path.startsWith(rule))
        for (const path of ['/account/signin/', '/edit/?slug=a', '/launch-status/', '/screener/report/abc/', '/search/?q=a'])
            assert.ok(blocked(path), path)
        for (const path of ['/', '/editors-picks/', '/screener/', '/launches/', '/sites/a/'])
            assert.ok(!blocked(path), path)
    })
})

describe('headers of the static site', () => {
    const yaml = readFileSync(join(root, '../render.yaml'), 'utf8')
    it('stops other sites from framing our pages, and keeps addresses to ourselves', () => {
        for (const [name, value] of [
            ['Content-Security-Policy', "frame-ancestors 'none'"],
            ['X-Frame-Options', 'DENY'],
            ['Strict-Transport-Security', 'max-age=31536000'],
            ['Referrer-Policy', 'strict-origin-when-cross-origin'],
            ['Permissions-Policy', 'camera=()'],
        ]) {
            const at = yaml.indexOf(`name: ${name}`)
            assert.ok(at > 0, `${name} is missing`)
            assert.ok(yaml.slice(at, at + 200).includes(value), `${name} must say ${value}`)
        }
    })
})
