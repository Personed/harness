import { once } from 'node:events'
import { request } from 'node:http'
import { createServer as httpsServer } from 'node:https'
import { execFileSync } from 'node:child_process'
import { createHash, X509Certificate, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProxyServer } from 'httpxy'
import { bubblewrap } from '../multi/native/namespaces.js'
import { portal } from '../multi/portal.js'

export const site = 'https://portal.example.test'
export const admin = { email:'operator@example.test', password:randomBytes(20).toString('hex') }
export const people = [0,1].map((_,i) => ({email:'member' + i + '@example.test',password:randomBytes(16).toString('hex')}))
const listen = async server => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}
export function send(port, origin, path, input, cookie, extra = {}) {
  const form = typeof input === 'string' || Buffer.isBuffer(input)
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
  const hosts = new Map()
  const portalDir = join(dir,'account-data')
  let service, port
  async function start() {
    service = await portal({ origin:site, env, dir:portalDir, isolate:options.isolate || bubblewrap })
    port = await listen(service.server)
    hosts.set(site,port)
  }
  await start()
  const api = (action, input, cookie, extra) => send(port,site,'/api/' + action,input,cookie,extra)
  t.after(async () => {
    await service.close()
    rmSync(dir,{ recursive:true, force:true })
  })
  return {dir,api,hosts,get port(){return port},async restart(){await service.close();await start()}}
}

export async function edge(t, hosts, dir) {
  const keyPath = join(dir,'edge.pem')
  const domains = [site].map(s=>new URL(s).hostname)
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
  return ['--host-resolver-rules='+domains.map(name=>'MAP '+name+':443 127.0.0.1:'+p).join(', ')+', MAP * ~NOTFOUND',
    '--ignore-certificate-errors-spki-list='+pin]
}
