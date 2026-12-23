/** Check a blank tab on fresh validation workers. Never load a provider or log Chromium output. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { browserRoot } from './paths.js'

export function diagnosis(message) {
  if (/running as root/i.test(message)) return 'root'
  if (/no usable sandbox|namespace sandbox|failed to move to new namespace|zygote_host_impl_linux|sandbox_linux|namespace_sandbox/i.test(message)) return 'sandbox'
  if (/error while loading shared libraries|not found.*required by|symbol lookup error/i.test(message)) return 'libraries'
  if (/permission denied|EACCES/i.test(message)) return 'permissions'
  if (/no space left on device/i.test(message)) return 'disk'
  if (/pthread_create|resource temporarily unavailable/i.test(message)) return 'process-limit'
  if (/out of memory|cannot allocate memory/i.test(message)) return 'memory'
  return 'launch'
}

export async function checkBrowser() {
  const dir = await mkdtemp(join(tmpdir(), 'vertra-preflight-'))
  const file = join(browserRoot,'chromium')
  const env = { HOME:dir, TMPDIR:dir, LANG:'C.UTF-8', PATH:'/usr/bin:/bin', XDG_CONFIG_HOME:dir, XDG_CACHE_HOME:dir }
  try {
    const version = () => spawnSync(file,['--version'],{env,cwd:dir,timeout:4000,encoding:'utf8'})
    if (version().status !== 0) env.LD_LIBRARY_PATH = join(browserRoot,'lib')
    const check = version()
    if (check.status !== 0) return diagnosis(check.stderr || check.error?.code || '')
    return await new Promise(resolve => {
      const chrome = spawn(file, ['--remote-debugging-pipe','--no-first-run','--disable-gpu','--disable-webgl',
        '--disable-dev-shm-usage','--disable-software-rasterizer','--disable-background-networking',
        '--user-data-dir='+join(dir,'profile'), 'about:blank'], {
        env, cwd:dir, detached:true, stdio:['ignore','ignore','pipe','pipe','pipe']
      })
      let stderr='', data='', ready=false, timeout=false
      const kill = () => { if (chrome.pid) try { process.kill(-chrome.pid,'SIGKILL') } catch {} }
      const timer = setTimeout(()=>{timeout=true;kill()},12000)
      const done = code => {
        clearTimeout(timer)
        kill()
        resolve(ready?'ready':timeout?'timeout':diagnosis(stderr+' '+code))
      }
      chrome.once('error',err=>done(err.code))
      chrome.once('close',done)
      chrome.stderr.on('data',chunk=>{ if (stderr.length<8192) stderr+=chunk.toString() })
      const input=chrome.stdio[3], output=chrome.stdio[4]
      input.on('error',()=>{})
      output.on('error',()=>{})
      output.on('data',chunk=>{
        if (ready || data.length>65536) return
        data+=chunk.toString()
        const end=data.indexOf('\0')
        if (end===-1) return
        try { ready=!!JSON.parse(data.slice(0,end)).result?.product } catch {}
        input.end('{"id":2,"method":"Browser.close"}\0')
      })
      input.write('{"id":1,"method":"Browser.getVersion"}\0')
    })
  } finally { await rm(dir,{recursive:true,force:true,maxRetries:4}) }
}
