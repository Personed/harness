// Package just the tracked application and its installer. Keep local workspaces,
// credentials, installed modules and tests out of the production archive.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { zipSync } from 'fflate'

const root = join(import.meta.dirname, '..')
const out = join(root, 'dist-multi')
const files = Object.create(null)
const names = execFileSync('git', ['ls-files', '-z', '--', 'index.js', 'package.json', 'package-lock.json',
  '.npmrc', 'LICENSE', 'vertracloud.config', 'vertra.patch.yml', 'components', 'dreaming', 'login',
  'multi', 'patches'], {cwd:root, encoding:'utf8'}).split('\0').filter(Boolean)
for (const name of names) {
  if (/^\.|\/\./.test(name) && name !== '.npmrc') continue
  const data = readFileSync(join(root, name))
  files[name] = name.endsWith('.bundle') ? [data, {level:0}] : data
}
if (!files['multi/native/system.js'] || !files['package-lock.json']) throw Error('Missing runtime or lockfile')
mkdirSync(out, {recursive:true})
writeFileSync(join(out, 'harness.zip'), zipSync(files, {level:6}))
console.log('dist-multi/harness.zip · 1536 MB')
