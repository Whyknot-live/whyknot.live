import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const workerRoot = path.resolve(scriptDir, '..')

const jsFiles = ['src/index.js', 'src/index.test.js']
const transpiler = new Bun.Transpiler({ loader: 'js' })

for (const relPath of jsFiles) {
  const fullPath = path.join(workerRoot, relPath)
  const source = readFileSync(fullPath, 'utf8')
  transpiler.transformSync(source)
}

const entrySource = readFileSync(path.join(workerRoot, 'src/index.js'), 'utf8')
const scanned = transpiler.scan(entrySource)
if (scanned.imports.length > 0 || /\brequire\s*\(/.test(entrySource)) {
  console.error('mail-worker/src/index.js must remain free of runtime dependencies')
  process.exit(1)
}

const wranglerToml = readFileSync(path.join(workerRoot, 'wrangler.toml'), 'utf8')
if (/^\s*MAIL_INBOUND_SECRET\s*=/m.test(wranglerToml)) {
  console.error('mail-worker/wrangler.toml must never contain MAIL_INBOUND_SECRET')
  process.exit(1)
}

console.info('mail-worker lint passed')
