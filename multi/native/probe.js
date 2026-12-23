import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { prepare } from './prepare.js'
import { environment, landlock, root } from './system.js'

export async function checkTools() {
  prepare()
  const dir = await mkdtemp(join(tmpdir(),'harness-native-'))
  try {
    const volume = join(dir,'private')
    const sentinel = join(dir,'outside')
    await writeFile(sentinel, 'outside')
    await mkdir(join(volume,'tmp'),{recursive:true})
    const env=environment(volume,'https://example.invalid')
    const run = promisify(execFile)
    const abi=await run('python3',['-I','-c','import ctypes; print(ctypes.CDLL(None).syscall(444,0,0,1))'],{env})
    console.log('Harness Linux ABI',Number(abi.stdout))
    const [bin,...args] = landlock(volume,[process.execPath,join(root,'multi/native/check.js'),sentinel])
    const {stdout} = await run(bin,args,{cwd:volume,env,
      timeout:35000,maxBuffer:64000}).catch(err => {
        // Only diagnostics from the blank, isolated test with a synthetic environment.
        console.warn('Harness tool check',String(err.stderr || '').replaceAll(root,'<app>').slice(0,480))
        throw err
      })
    return JSON.parse(stdout)
  } finally { await rm(dir,{recursive:true,force:true,maxRetries:3}) }
}
