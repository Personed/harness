/** Compatibility checks for the dependency overrides in this release. */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire, registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { test } from 'node:test'

test('the installed skill reader selects files and enforces its size and license checks', async t => {
  // Expose the private helper only in the test process, without a network download.
  const target = import.meta.resolve('@deepseek-ai/dsh-upstream-skills')
  const hook = registerHooks({
    load(url, context, next) {
      const loaded = next(url, context)
      if (url !== target) return loaded
      return { ...loaded, source: loaded.source + '\nexport { readArchive }\n' }
    },
  })
  t.after(() => hook.deregister())
  const { readArchive } = await import(target)
  const { create } = createRequire(target)('tar')
  const cwd = mkdtempSync(join(tmpdir(), 'harness-archive-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  mkdirSync(join(cwd, 'project', 'sample'), { recursive: true })
  writeFileSync(join(cwd, 'project', 'LICENSE'), 'test')
  writeFileSync(join(cwd, 'project', 'other'), 'ignored')
  writeFileSync(join(cwd, 'project', 'sample', 'SKILL.md'), 'demo')
  const archive = () => Readable.fromWeb(create({ gzip: true, cwd }, ['project']))
  const options = { directory: 'sample', license: 'LICENSE', exclude: [] }
  const files = await readArchive(archive(), options, 8)
  assert.equal(files.get('sample/SKILL.md').toString(), 'demo')
  assert.equal(files.get('LICENSE').toString(), 'test')
  assert.equal(files.size, 2)
  await assert.rejects(readArchive(archive(), options, 7), /exceed/u)
  await assert.rejects(readArchive(archive(), { ...options, license: 'missing' }, 8), /no missing/u)
})

test('MCP modules load and the Office ZIP dependency round-trips an attachment', async () => {
  await import('@deepseek-ai/dsh-mcp-client')
  await import('@deepseek-ai/dsh-cua-mcp')
  const { zipSync, unzipSync } = createRequire(import.meta.resolve('@deepseek-ai/libreoffice-kit'))('fflate')
  const data = Buffer.from('example')
  assert.deepEqual(Buffer.from(unzipSync(zipSync({ 'sample.txt': data }))['sample.txt']), data)
})

test('both installed pi-ai entries offer Savant without taking over custom subq endpoints', async t => {
  const entries = ['@deepseek-ai/dsh-llm-pi-ai', '@deepseek-ai/dsh-llm-pi-ai/provider']
    .map(id => import.meta.resolve(id))
  const hook = registerHooks({
    load(url, context, next) {
      const loaded = next(url, context)
      if (!entries.includes(url)) return loaded
      return { ...loaded, source: loaded.source + '\nexport { catalogProvider, catalogModels }\n' }
    },
  })
  t.after(() => hook.deregister())
  for (const entry of entries) {
    const { catalogProvider, catalogModels } = await import(entry)
    assert.ok(catalogModels('nvidia').size > 0)
    assert.deepEqual([...catalogModels('subq').keys()], ['subq-savant-latest', 'subq-savant-1.4', 'subq-savant-1.5'])
    const provider = catalogProvider('subq')
    assert.equal(provider.baseUrl, 'https://api.subq.ai/v1')
    const auth = await provider.auth.apiKey.resolve({
      signal: new AbortController().signal,
      ctx: { env: key => key === 'SUBQ_API_KEY' ? 'local-test-only' : undefined },
    })
    assert.equal(auth.source, 'SUBQ_API_KEY')
    const custom = { api: 'openai-completions', baseURL: 'https://custom.example.invalid/v1' }
    assert.equal(catalogProvider('subq', custom), undefined)
    assert.equal(catalogModels('subq', custom).size, 0)
  }
})
