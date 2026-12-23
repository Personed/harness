// Single application, fixed manifest. Never include the database or the local browser.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'

const root = join(import.meta.dirname, '..')
const out = join(root, 'dist-multi')
const files = Object.create(null)
for (const name of ['index.js', 'LICENSE', 'vertracloud.config', 'multi/store.js', 'multi/common.js',
  'multi/portal.js', 'multi/web.js', 'multi/browser/entry.js', 'multi/browser/sync.js', 'multi/browser/routes.js', 'multi/models.js',
  'multi/public/portal.js', 'multi/public/index.html', 'multi/public/portal.css'])
  files[name] = readFileSync(join(root, name))
files['multi/harness.bundle'] = [readFileSync(join(root, 'multi/harness.bundle')), { level: 0 }]
const { version, engines, dependencies: { fflate } } = JSON.parse(readFileSync(join(root, 'package.json')))
files['package.json'] = Buffer.from(JSON.stringify({ name: 'harness-vertra', private: true, version,
  type: 'module', main: 'index.js', engines, dependencies: { fflate }, scripts: { start: 'node index.js' } }, null, 2))
mkdirSync(out, { recursive: true })
writeFileSync(join(out, 'harness.zip'), zipSync(files, {level:6}))
console.log('dist-multi/harness.zip · 512 MB')
