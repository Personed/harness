// The startup check uses only a fresh temporary workspace and about:blank.
// No provider, user configuration or model is involved.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkBrowser } from '../../login/preflight.js'
import * as pty from 'node-pty'

const exec = (name, args) => execFileSync(name,args,{timeout:8000,stdio:'pipe',encoding:'utf8'}).trim()
const check = fn => { try { return fn() } catch (err) { return err.code || 'failed' } }
const tools = {
  abi: check(()=>Number(exec('python3',['-I','-c','import ctypes; print(ctypes.CDLL(None).syscall(444,0,0,1))']))),
  fs: check(()=>{
    const file = join(process.env.HOME,'check')
    writeFileSync(file,'private')
    if (readFileSync(file,'utf8') !== 'private') return false
    try { readFileSync(process.argv[2]); return false } catch(err) { return ['EACCES','ENOENT'].includes(err.code) }
  }),
  bash:check(()=>exec('bash',['-c','printf ok'])==='ok'),
  npm:check(()=>/^\d+\./.test(exec('npm',['--version']))),
  git:check(()=>exec('git',['--version']).startsWith('git version')),
  python:check(()=>exec('python3',['-I','-c','print(2+2)'])==='4'),
  openpty:check(()=>exec('python3',['-I','-c','import os\ntry: os.openpty(); print("ok")\nexcept OSError as e: print(e.errno)'])),
  compiler:check(()=>exec('cc',['--version']).length>0),
}
console.error('verified',JSON.stringify(tools))
tools.pty = await new Promise(resolve=>{
  let child
  try { child=pty.spawn('/bin/bash',['-c','printf terminal'],{cwd:process.cwd(),env:process.env}) }
  catch (error) { return resolve(String(error.message).slice(0,60)) }
  let output=''
  const timer=setTimeout(()=>{try { child.kill() } catch {} resolve(false)},4000)
  child.onData(s=>{output+=s})
  child.onExit(()=>{clearTimeout(timer);resolve(output.includes('terminal') || 'no-output')})
})
console.error('tty',String(tools.pty))
tools.chromium = await checkBrowser().catch(()=> 'unavailable')
console.log(JSON.stringify(tools))
