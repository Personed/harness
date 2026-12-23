import { createProxyServer } from 'httpxy'
import { join } from 'node:path'
import { digest, fail } from '../common.js'
import { prepareVolume } from './volume.js'
import { headroomMiB } from '../../login/memory.js'
import { launch } from './host.js'

export const mount = uid => '/_h/' + digest(uid).slice(0,24) + '/'

function proxyFor({port, key, cookie}, path) {
  const proxy = createProxyServer({
    target:new URL('http://127.0.0.1:'+port), xfwd:false, maxRedirects:0,
    changeOrigin:false, upgradeTimeout:12000, headers:{'x-harness-private':key},
  })
  proxy.on('proxyRes', upstream => {
    const h = upstream.headers
    const viewer = h['set-cookie']?.find(c=>c.startsWith('__Secure-vertra-viewer='))
    delete h['set-cookie']
    if (viewer) h['set-cookie'] = [viewer.replace('; Path=/', '; Path=' + path)]
    for (const name of Object.keys(h)) {
      if (name.startsWith('access-control-') || ['clear-site-data','service-worker-allowed','alt-svc'].includes(name))
        delete h[name]
    }
    h['cache-control']='private, no-store'
    h['referrer-policy']='no-referrer'
    h['x-frame-options']='DENY'
  })
  return {proxy,cookie}
}

// One native DSH per active account, re-used across tabs. Do not expose the
// private login URL or a worker allocation API to the browser.
export function gateway({origin, db, dir, isolate}) {
  const entries = new Map()
  const base = join(dir,'..','members')
  let closed=false
  function discard(entry) {
    if (entries.get(entry.uid)===entry) entries.delete(entry.uid)
    for (const socket of entry.sockets.keys()) socket.destroy()
  }
  function stop(entry) {
    if (!entry.stopping) {
      entry.stopping=entry.engine.stop().finally(()=>discard(entry))
      for (const socket of entry.sockets.keys()) socket.destroy()
    }
    return entry.stopping
  }
  function sweep() {
    for (const entry of entries.values()) {
      for (const [socket,hash] of entry.sockets) if (!db.session(hash,true)) socket.destroy()
      if (!db.get('SELECT 1 FROM sessions WHERE uid=? AND expires>?',entry.uid,Date.now())) void stop(entry)
    }
  }
  const interval = setInterval(sweep,10000).unref()
  function start(uid) {
    const starting=[...entries.values()].filter(e=>!e.running).length
    if (headroomMiB() < 250*(starting+1))
      fail(503,'O Harness está com pouca memória. Encerre tarefas em execução e tente novamente.')

    const path=mount(uid)
    const volume=prepareVolume(base,uid,()=>db.get('SELECT image FROM workspaces WHERE uid=?',uid)?.image)
    const entry={uid,sockets:new Map()}
    entry.engine=launch(volume,origin,path,isolate,()=>discard(entry))
    entry.ready=entry.engine.ready.then(host=>{
      entry.running=true
      return proxyFor(host,path)
    })
    entries.set(uid,entry)
    return entry
  }
  async function forward(req,res,me,head) {
    if (!me) fail(401)
    const prefix=mount(me.id)
    if (!req.url.startsWith(prefix)) fail(403)
    const path=req.url.slice(prefix.length-1)
    const url=new URL(path,origin)
    if (path.startsWith('//') || url.origin!==origin || url.searchParams.has('token') ||
        url.searchParams.has('login') || url.pathname.startsWith('/pairing/') ||
        req.headers['service-worker'] || req.headers['sec-fetch-dest']==='serviceworker') fail(403)
    if (entries.get(me.id)?.stopping) await entries.get(me.id).stopping
    if (closed || !db.session(me.hash,true)) fail(401)
    const entry=entries.get(me.id) || start(me.id)
    const {proxy,cookie}=await entry.ready.catch(err=>{
      void stop(entry)
      console.error('Native startup failed',err.message.startsWith('Native host stopped:') ? err.message : err.name)
      fail(503,'Não foi possível iniciar o Harness. Atualize a página para tentar novamente.')
    })
    if (closed || entry.stopping || entries.get(me.id)!==entry || !db.session(me.hash,true)) fail(401)
    if (res.destroyed) return
    req.url=path
    const viewer=req.headers.cookie?.split(';').map(v=>v.trim()).find(v=>/^__Secure-vertra-viewer=[\w-]{43}$/.test(v))
    req.headers.cookie=cookie+(viewer?'; '+viewer:'')
    for (const name of Object.keys(req.headers)) {
      if (/^(authorization$|proxy-|forwarded$|x-forwarded-|x-harness-)/.test(name) &&
          name!=='x-harness-dreaming') delete req.headers[name]
    }
    entry.sockets.set(res,me.hash)
    res.once('close',()=>entry.sockets.delete(res))
    if (head) return proxy.ws(req,res,{},head)
    return proxy.web(req,res)
  }
  return {forward,sweep,async close(){
    closed=true
    clearInterval(interval)
    await Promise.all([...entries.values()].map(stop))
  }}
}
