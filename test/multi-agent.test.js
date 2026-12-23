import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync,rmSync,mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { agentCheck } from '../multi/native/agent.js'
import { environment } from '../multi/native/system.js'

test('DSH workspace-write runs Python and installs a local npm package offline, packaged ripgrep searches',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'agent-check-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const env=environment(dir,'https://example.invalid')
  mkdirSync(join(dir,'tmp'))
  assert.deepEqual(await agentCheck(dir,env),{agentBash:true,search:true,npmInstall:true})
})
