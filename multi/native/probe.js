import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { environment, landlock, root } from './system.js'

export async function checkTools() {
  const dir = await mkdtemp(join(tmpdir(),'harness-native-'))
  try {
    const volume = join(dir,'private')
    const sentinel = join(dir,'outside')
    await writeFile(sentinel, 'outside')
    await mkdir(join(volume,'tmp'),{recursive:true})
    const [bin,...args] = landlock(volume,[process.execPath,join(root,'multi/native/check.js'),sentinel])
    const {stdout} = await promisify(execFile)(bin,args,{cwd:volume,env:environment(volume,'https://example.invalid'),
      timeout:35000,maxBuffer:64000})
    return JSON.parse(stdout)
  } finally { await rm(dir,{recursive:true,force:true,maxRetries:3}) }
}
