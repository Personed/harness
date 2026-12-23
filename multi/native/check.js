import './terminal.js'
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
  compiler:check(()=>{
    writeFileSync('hello.c','int main(void) { return 0; }')
    exec('cc',['hello.c','-o','hello'])
    return exec('./hello',[])===''
  }),
  package:check(()=>{
    writeFileSync('package.json',JSON.stringify({name:'local-fixture',version:'1.0.0'}))
    return exec('npm',['pack','--offline','--ignore-scripts']).includes('local-fixture-1.0.0.tgz')
  }),
}
tools.pty = await new Promise(resolve=>{
  let child
  try { child=pty.spawn('/bin/bash',['-c','test -t 0 && read line && echo ready-$line'],{cwd:process.cwd(),env:process.env}) }
  catch { return resolve(false) }
  let output=''
  const timer=setTimeout(()=>{try { child.kill() } catch {} resolve(false)},4000)
  child.onData(s=>{output+=s})
  child.resize(102,40)
  child.write('terminal\r')
  child.onExit(()=>{clearTimeout(timer);resolve(output.includes('ready-terminal') || 'no-output')})
})
try {
  const {agentCheck}=await import('./agent.js')
  Object.assign(tools,await agentCheck(process.cwd(),process.env))
} catch { tools.agentBash=false }
tools.chromium = await checkBrowser().catch(()=> 'unavailable')
console.log(JSON.stringify(tools))
