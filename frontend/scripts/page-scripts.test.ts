import { describe, it } from 'bun:test'
import assert from 'node:assert'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'

// Code inside <script> in an .astro file is bundled, but no type check reads it: a wrong name
// there passes every test and breaks the page for visitors. This finds names that exist nowhere.
const frontend = join(import.meta.dir, '..')
const root = join(frontend, 'src')

function unknownNames(sources: Map<string, string>): string[] {
    const dir = mkdtempSync(join(tmpdir(), 'page-scripts-'))
    try {
        for (const [name, code] of sources) {
            mkdirSync(dirname(join(dir, name)), { recursive: true })
            writeFileSync(join(dir, name), `export {};\n${code}`)
        }
        writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
            compilerOptions: {
                target: 'esnext', module: 'esnext', moduleResolution: 'bundler', lib: ['esnext', 'dom', 'dom.iterable'],
                types: [], noEmit: true, noResolve: true, skipLibCheck: true, strict: false,
            },
            include: ['**/*.ts'],
        }))
        const run = Bun.spawnSync([join(frontend, 'node_modules/.bin/tsc'), '-p', dir, '--pretty', 'false'])
        return run.stdout.toString().split('\n').filter((line) => /error TS(2304|2552|18004):/.test(line))
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
}

describe('scripts inside pages', () => {
    it('use no name that does not exist', () => {
        const sources = new Map<string, string>()
        for (const file of new Bun.Glob('**/*.astro').scanSync(root)) {
            const text = readFileSync(join(root, file), 'utf8')
            let part = 0
            for (const [, attributes, code] of text.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
                // Data blocks are not code, and scripts with define:vars get names from outside.
                if (/application\/|define:vars|set:html|src=/.test(attributes) || !code.trim()) continue
                sources.set(`${relative('.', file)}.${part++}.ts`, code)
            }
        }
        assert.ok(sources.size > 10, 'the reader found the scripts')
        // Loaded by a tag of their own.
        const known = /Cannot find name '(Razorpay|gtag|dataLayer|adsbygoogle)'/
        assert.deepStrictEqual(unknownNames(sources).filter((line) => !known.test(line)), [])
    }, 30_000)

    it('would have found a wrong name', () => {
        assert.strictEqual(unknownNames(new Map([['x.ts', 'const apiBaseUrl = 1; fetch(`${apiBase}`); void apiBaseUrl']])).length, 1)
    }, 30_000)
})
