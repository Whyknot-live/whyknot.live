import { describe, it } from 'bun:test'
import assert from 'node:assert'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'

// Code inside <script> in an .astro file is bundled, but no type check reads it: a wrong name
// there passes every test and breaks the page for visitors. This finds names that exist nowhere.
const root = join(import.meta.dir, '../src')
const files = [...new Bun.Glob('**/*.astro').scanSync(root)].map((file) => join(root, file))
const NAME_NOT_FOUND = new Set([2304, 2552, 18004])

export function unknownNames(sources: Map<string, string>): string[] {
    const options: ts.CompilerOptions = {
        target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
        lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], types: [], noEmit: true, noResolve: true, skipLibCheck: true,
    }
    const host = ts.createCompilerHost(options)
    const real = host.getSourceFile.bind(host)
    host.getSourceFile = (name, target) => sources.has(name)
        ? ts.createSourceFile(name, sources.get(name) as string, target, true, ts.ScriptKind.TS)
        : real(name, target)
    const exists = host.fileExists.bind(host)
    host.fileExists = (name) => sources.has(name) || exists(name)
    const program = ts.createProgram([...sources.keys()], options, host)
    return [...sources.keys()].flatMap((name) =>
        program.getSemanticDiagnostics(program.getSourceFile(name))
            .filter((found) => NAME_NOT_FOUND.has(found.code))
            .map((found) => `${name}: ${ts.flattenDiagnosticMessageText(found.messageText, ' ')}`))
}

describe('scripts inside pages', () => {
    it('use no name that does not exist', () => {
        const sources = new Map<string, string>()
        for (const file of files) {
            const text = readFileSync(file, 'utf8')
            let part = 0
            for (const [, attributes, code] of text.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
                // Data blocks are not code, and inline scripts with define:vars get names from outside.
                if (/application\/|define:vars|set:html|src=/.test(attributes) || !code.trim()) continue
                sources.set(`/pages/${relative(root, file)}.${part++}.ts`, `export {};\n${code}`)
            }
        }
        assert.ok(sources.size > 10, 'the reader found the scripts')
        // Google's and the framework's own globals.
        const known = /Cannot find name '(Razorpay|gtag|dataLayer|adsbygoogle)'/
        assert.deepStrictEqual(unknownNames(sources).filter((line) => !known.test(line)), [])
    })
    it('would have found the wrong name', () => {
        assert.strictEqual(unknownNames(new Map([['/pages/x.ts', 'export {}; const apiBaseUrl = 1; fetch(`${apiBase}`); void apiBaseUrl']])).length, 1)
    })
})
