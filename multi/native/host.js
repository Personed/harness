import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { createInterface } from 'node:readline'
import { mkdtempSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { secret } from '../common.js'
import { environment, root, landlock } from './system.js'

function exchange(port, key, host, token) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname:'127.0.0.1', port, headers:{host,'x-harness-private':key},
      path:'/?token='+token, timeout:6000, agent:false }, res => {
      res.resume()
      const cookie=res.headers['set-cookie']?.find(s=>/^dsh-auth-[\w-]{43}=/.test(s))
      if (res.statusCode!==303 || !cookie) return reject(Error('Native session exchange failed'))
      resolve(cookie.split(';')[0])
    })
    req.on('timeout',()=>req.destroy(Error('Timeout')))
    req.on('error',reject)
    req.end()
  })
}

export function launch(volume, origin, path, isolate, onExit) {
  const key=secret()
  const host=new URL(origin).host
  const publicURL=origin+path
  // DSH's inner command sandbox permits /tmp. The outer domain grants only
  // this single random directory. Keep the node/npm cache within that grant.
  const temp=isolate===landlock ? mkdtempSync('/tmp/harness-job-') : undefined
  const cleanup=()=>temp && rm(temp,{recursive:true,force:true,maxRetries:2}).catch(()=>{})
  let child
  try {
    const [file,...args]=isolate(volume,[process.execPath,'--max-old-space-size=256',
      '--max-semi-space-size=3','--optimize-for-size','--import',join(root,'login/return.js'),'--import',join(root,'multi/native/boot.js'),
      join(root,'node_modules/@deepseek-ai/dsh/lib/bin.js'),'web','--patch',join(root,'vertra.patch.yml'),
      '--no-open','--host','127.0.0.1','--port','0','--public-url',publicURL,'--trusted-host',host],temp)
    child=spawn(file,args,{detached:true,cwd:volume,stdio:['ignore','pipe','pipe'],
      env:{ ...environment(volume,origin,temp), HARNESS_PRIVATE_KEY:key, HARNESS_LOCAL_LOGIN:'1' }})
  } catch(error) {void cleanup(); throw error}
  // Never write DSH stderr or the login announcement to the application log.
  let code
  child.stderr.on('data',part=>{
    code ??= part.toString().match(/\b(?:EACCES|EPERM|ENOENT|ENOSPC|ENOMEM|ERR_[A-Z_]+)\b/)?.[0]
  })
  const exited=new Promise(resolve=>{
    child.once('error',resolve)
    child.once('exit',resolve)
  })
  const ready=new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>reject(Error('Native host timeout')),60000)
    const input=createInterface({input:child.stdout})
    const prefix='dsh web: '+publicURL+'?token='
    let port
    input.on('line',line=>{
      if (!port && /^harness port [0-9]{1,5}$/.test(line)) port=Number(line.split(' ')[2])
      if (!port || !line.startsWith(prefix)) return
      clearTimeout(timeout)
      input.close()
      child.stdout.resume()
      const token=line.slice(prefix.length).trim()
      if (!/^[\w-]{43}$/.test(token)) return reject(Error('Invalid host announcement'))
      exchange(port,key,host,token).then(cookie=>resolve({port,key,cookie}),reject)
    })
    exited.then(()=>{
      clearTimeout(timeout)
      reject(Error('Native host stopped: '+(code||'exit')))
      void cleanup()
      onExit()
    })
  })
  async function stop() {
    if (child.exitCode!==null || child.signalCode!==null) return
    child.kill('SIGTERM')
    const timer=setTimeout(()=>child.kill('SIGKILL'),7500)
    await exited
    clearTimeout(timer)
  }
  return {ready,stop}
}
