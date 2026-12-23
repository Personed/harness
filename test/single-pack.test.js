import assert from 'node:assert/strict'
import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'

test('o pacote único inclui os dois modos e exclui dados, credenciais e provisionamento', () => {
  execFileSync(process.execPath, ['multi/pack.js'])
  const entries = unzipSync(readFileSync('dist-multi/harness-unico.zip'))
  const files = Object.keys(entries)
  assert.ok(!files.some(f => /^(data\/|node_modules\/|test\/|\.env|multi\/(provider|worker|broker|portal|runtime)[.\/-])/.test(f)))
  assert.ok(!files.some(f => /\.(zip|bin|sqlite|log)$/.test(f)))
  for (const name of ['multi/single.js', 'multi/native.js', 'multi/public/workspace.html',
    'dreaming/github.js','dreaming/semantic.js','multi/boot.mjs','package-lock.json','index.js'])
    assert.ok(entries[name], name)
  assert.match(Buffer.from(entries['vertracloud.config']).toString(), /^MEMORY=1536$/m)
  assert.ok(!files.some(f => f.endsWith('.js') && Buffer.from(entries[f]).includes('VERTRA_API_KEY')))
})
