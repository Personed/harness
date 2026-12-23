import { once } from 'node:events'
import { createServer, request } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, X509Certificate, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createProxyServer } from 'httpxy'
import { portal } from '../multi/portal.js'
import { worker } from '../multi/worker.js'

export const site = 'https://portal.example.test'
export const names = ['https://amber.tenant.invalid','https://sky.tenant.invalid']
export const admin = { email:'operator@example.test', password:randomBytes(20).toString('hex') }
export const people = names.map((_,i) => ({email:'member' + i + '@example.test',password:randomBytes(16).toString('hex')}))
const root = resolve(import.meta.dirname, '..')
const listen = async server => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}
async function freePort() {
  const s = createServer(), port = await listen(s)
  await new Promise(resolve => s.close(resolve))
  return port
}
export function send(port, origin, path, input, cookie, extra = {}) {
  const form = typeof input === 'string'
  const data = form ? input : input && JSON.stringify(input)
  const headers = { host: new URL(origin).host, ...(data ? { origin,
    'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' } : {}), ...extra }
  if (cookie) headers.cookie = cookie
  return new Promise((resolve,reject) => {
    const req = request({hostname:'127.0.0.1', port, path, headers, method:data ? 'POST':'GET',agent:false,
      signal:AbortSignal.timeout(75000)}, async res => {
      const chunks = []
      try {
        for await (const part of res) chunks.push(part)
        const text = Buffer.concat(chunks).toString()
        resolve({ status:res.statusCode, headers:res.headers, text,
          cookie:res.headers['set-cookie']?.[0].split(';')[0],
          json:res.headers['content-type']?.startsWith('application/json') ? JSON.parse(text) : null })
      } catch (err) { reject(err) }
    })
    req.on('error',reject)
    req.end(data)
  })
}
export async function fixture(t, options = {}) {
  const dir = mkdtempSync(join(tmpdir(),'harness-users-'))
  const env = {MULTI_ADMIN_EMAIL:admin.email,MULTI_ADMIN_PASSWORD:admin.password,...options.env}
  const hosts = new Map(), runtimes = []
  const portalDir = join(dir,'account-data')
  let service, port
  async function start() {
    service = await portal({ origin:site, env, dir:portalDir, create:options.create })
    port = await listen(service.server)
    hosts.set(site,port)
  }
  await start()
  const api = (action, input, cookie, extra) => send(port,site,'/api/' + action,input,cookie,extra)
  t.after(async () => {
    await Promise.all(runtimes.map(r=>r.close()))
    await service.close()
    rmSync(dir,{ recursive:true, force:true })
  })
  async function launch(i, key, isolated = false) {
    const origin = names[i], volume = join(dir,'volume'+i), internal = await freePort()
    mkdirSync(volume, {recursive:true})
    const data = join(volume,'tenant')
    let appPort, close, pid
    if (isolated) {
      appPort = await freePort()
      const workerSource = `
        import { worker } from './multi/worker.js'
        import { request } from 'node:http'
        import { existsSync,readFileSync } from 'node:fs'
        const transport = fields => new Promise((resolve,reject)=>{
          const req = request({hostname:'127.0.0.1',port:${port},path:'/internal/worker',method:'POST',
            headers:{host:'portal.example.test','content-type':'application/json',authorization:'Bearer '+process.env.MULTI_WORKER_KEY}},async res=>{
            let s = ''
            for await (const chunk of res) s+=chunk
            if(res.statusCode!==200) return reject(Object.assign(Error('Denied'),{status:403}))
            resolve(JSON.parse(s))
          })
          req.on('error',reject).end(JSON.stringify(fields))
        })
        const workerApp = await worker({ portalURL:'${site}', key:process.env.MULTI_WORKER_KEY, env:process.env,
          dir:'/volume/tenant', port:${internal}, transport, interval:350 })
        if(existsSync('${portalDir}/portal.sqlite') || existsSync('${dir}/volume${1-i}') ||
          existsSync('/volume/only-${1-i}') || readFileSync('/volume/only-${i}','utf8')!=='mine' ||
          existsSync('/srv/data') || process.env.MULTI_ADMIN_PASSWORD || process.env.VERTRA_API_KEY)
          throw Error('unexpected volume')
        workerApp.server.listen(${appPort},'127.0.0.1',()=>console.log('ready'))
        process.on('SIGTERM',async()=>{await workerApp.close();process.exit()})`
      const args = ['--die-with-parent','--new-session','--unshare-pid','--unshare-uts','--unshare-ipc','--unshare-user',
        '--cap-drop','ALL','--ro-bind','/usr','/usr','--symlink','usr/bin','/bin','--symlink','usr/lib','/lib',
        '--symlink','usr/lib64','/lib64','--dev','/dev','--proc','/proc','--tmpfs','/tmp','--ro-bind','/etc/passwd','/etc/passwd',
        '--ro-bind','/etc/hosts','/etc/hosts','--ro-bind',process.execPath,'/tools/node','--bind',volume,'/volume']
      for (const name of ['package.json','node_modules','login','multi','dreaming','vertra.patch.yml']) {
        args.push('--ro-bind',join(root,name),'/srv/'+name)
      }
      args.push('--chdir','/srv','--','/tools/node','--max-old-space-size=80','--input-type=module','-e',workerSource)
      const child = spawn('bwrap',args,{env:{MULTI_WORKER_KEY:key,PATH:'/tools:/usr/bin:/bin',HOME:'/tmp'},
        stdio:['ignore','pipe','pipe']})
      const done = once(child,'exit')
      let diagnostics=''
      child.stderr.on('data',s=>{diagnostics+=s.toString().replace(/[\w-]{30,}/g,'*')})
      close = async()=>{ if(child.exitCode===null && child.signalCode===null) child.kill('SIGTERM');await done }
      pid=child.pid
      await Promise.race([once(child.stdout,'data',{signal:AbortSignal.timeout(15000)}),
        done.then(()=>{throw Error('Sandbox startup failed '+diagnostics.slice(0,300))})])
    } else {
      const transport = async fields => {
        const result = await send(port,site,'/internal/worker',fields,null,{ origin:'',authorization:'Bearer '+key })
        if (result.status !== 200) throw Object.assign(Error('Denied'), {status:result.status})
        return result.json
      }
      const app = await worker({ portalURL:site,key,env:{},dir:data,port:internal,transport,interval:250 })
      close=app.close
      appPort=await listen(app.server)
    }
    hosts.set(origin,appPort)
    const item = { port:appPort, data, pid, close,
      request:(...args)=>send(appPort,origin,...args),
      join:(ticket)=>send(appPort,origin,'/_space/join','ticket='+ticket,null,{origin:site}) }
    runtimes.push(item)
    return item
  }
  for (let i=0;i<2;i++) {
    mkdirSync(join(dir,'volume'+i))
    writeFileSync(join(dir,'volume'+i,'only-'+i),'mine')
  }
  async function setup(isolated=false) {
    const operator = (await api('login',admin)).cookie
    const accounts = []
    for (let i=0;i<2;i++) {
      const cookie = (await api('register',people[i])).cookie
      const uid = (await api('state',null,cookie)).json.me.id
      const provision = await api('admin',{ action:'bind',uid,origin:names[i] },operator)
      const key = provision.json.setup.MULTI_WORKER_KEY
      const instance = await launch(i,key,isolated)
      accounts.push({cookie,uid,instance,key})
    }
    return {operator,accounts}
  }
  return {dir,api,hosts,setup,launch,get port(){return port},async restart(){await service.close();await start()}}
}

export async function edge(t, hosts, dir) {
  const keyPath = join(dir,'edge.pem')
  const domains = [site,...names].map(s=>new URL(s).hostname)
  const cert = execFileSync('openssl',['req','-nodes','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256',
    '-days','1','-subj','/CN='+domains[0],'-addext','subjectAltName='+domains.map(n=>'DNS:'+n).join(','),
    '-keyout',keyPath],{stdio:['ignore','pipe','ignore']})
  const key = new X509Certificate(cert).publicKey.export({format:'der',type:'spki'})
  const pin = createHash('sha256').update(key).digest('base64')
  const cache = new Map()
  const proxyFor = req => {
    const port = hosts.get('https://'+req.headers.host)
    if (!cache.has(port)) cache.set(port,createProxyServer({ target:'http://127.0.0.1:'+port, xfwd:false }))
    return cache.get(port)
  }
  const server=httpsServer({cert,key:readFileSync(keyPath)}, (req,res) => {
    proxyFor(req).web(req,res).catch(()=>res.destroy())
  })
  server.on('upgrade',(req,socket,head)=>{
    proxyFor(req).ws(req,socket,{},head).catch(()=>socket.destroy())
  })
  const p=await listen(server)
  t.after(()=>{server.close();server.closeAllConnections()})
  return ['--host-resolver-rules='+domains.map(name=>'MAP '+name+':443 127.0.0.1:'+p).join(', '),
    '--ignore-certificate-errors-spki-list='+pin]
}
