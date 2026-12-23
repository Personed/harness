import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import WebSocket from 'ws'
import { setTimeout as delay } from 'node:timers/promises'
import { fixture, names } from './multi-fixture.js'

function pss(root) {
  const children = new Map()
  for (const file of readdirSync('/proc').filter(n=>/^\d+$/.test(n))) {
    try {
      const parent = Number(/^PPid:\s+(\d+)/m.exec(readFileSync('/proc/'+file+'/status','utf8'))[1])
      if (!children.has(parent)) children.set(parent,[])
      children.get(parent).push(Number(file))
    } catch {}
  }
  function sum(pid) {
    let own=0
    try { own=Number(/^Pss:\s+(\d+)/m.exec(readFileSync('/proc/'+pid+'/smaps_rollup','utf8'))[1]) } catch {}
    return (children.get(pid)||[]).reduce((n,p)=>n+sum(p),own)
  }
  return Math.round(sum(root)/1024)
}
test('two Linux sandboxes run real DSH with separate accounts, storage and WebSockets', {timeout:100000}, async t=>{
  const f = await fixture(t,{env:{MULTI_CONCURRENCY:'1'}})
  const {operator, accounts:[a,b]}=await f.setup(true)
  const [wa,wb]=[a.instance,b.instance]
  let peak=0, workerPeak=0
  const sample=()=>{
    peak=Math.max(peak,pss(process.pid))
    workerPeak=Math.max(workerPeak,pss(wa.pid),pss(wb.pid))
  }
  const measurement=setInterval(sample,200)
  t.after(()=>clearInterval(measurement))
  sample()
  assert.equal((await wa.request('/')).status,401)
  const ta=(await f.api('open',{},a.cookie)).json
  assert.ok(ta.ticket)
  assert.equal((await wb.join(ta.ticket)).status,403)
  const ca=(await wa.join(ta.ticket)).cookie
  assert.ok(ca)
  assert.equal((await wa.join(ta.ticket)).status,403)
  assert.equal((await wb.request('/',null,ca)).status,401)
  const first=await wa.request('/',null,ca)
  assert.equal(first.status,200,first.text.slice(0,100))
  assert.ok(!first.headers['set-cookie'])
  assert.ok(existsSync(join(wa.data,'dsh')))
  writeFileSync(join(wa.data,'workspace','owner-a.txt'),'only A')
  assert.ok(!existsSync(join(wb.data,'workspace','owner-a.txt')))
  const queued=await f.api('open',{},b.cookie)
  assert.equal(queued.json.position,1)
  const socket=new WebSocket('ws://127.0.0.1:'+wa.port+'/api/remote.mux',{headers:{
    cookie:ca,host:new URL(names[0]).host,origin:names[0]}})
  await once(socket,'open')
  const closed=once(socket,'close',{signal:AbortSignal.timeout(5000)})
  assert.equal((await f.api('admin',{action:'suspend',uid:a.uid},operator)).status,200)
  await closed
  assert.equal((await f.api('open',{},a.cookie)).status,401)
  assert.ok([401,403,503].includes((await wa.request('/',null,ca)).status))
  const tb=(await f.api('open',{},b.cookie)).json
  const cb=(await wb.join(tb.ticket)).cookie
  assert.ok(cb)
  assert.equal((await wb.request('/',null,cb)).status,200)
  assert.ok(!existsSync(join(wb.data,'workspace','owner-a.txt')))
  assert.ok(!existsSync(join(wa.data,'login.txt')))
  assert.equal(readFileSync(join(wa.data,'workspace','owner-a.txt'),'utf8'),'only A')
  assert.equal((await wb.request('/',null,ca)).status,401)
  assert.ok([401,403,503].includes((await wa.request('/',null,cb)).status))
  assert.equal((await f.api('logout',{},b.cookie)).status,200)
  await delay(700)
  assert.ok([401,403].includes((await wb.request('/',null,cb)).status))
  sample()
  t.diagnostic('Peak MiB PSS, portal + test driver + both workers: '+peak+'; largest worker: '+workerPeak)
  assert.ok(peak>0 && peak<1536 && workerPeak>0 && workerPeak<512)
})

test('two live Harness processes serve independent workspaces concurrently within 1536 MB', {timeout:100000}, async t=>{
  const f = await fixture(t,{env:{ MULTI_REMOTE_LOGIN:'true' }})
  const { operator, accounts:[a,b] } = await f.setup(true)
  const [wa, wb] = [a.instance,b.instance]
  let peak=0, workerPeak=0
  const sample=()=>{
    peak=Math.max(peak,pss(process.pid))
    workerPeak=Math.max(workerPeak,pss(wa.pid),pss(wb.pid))
  }
  const measurement=setInterval(sample,150)
  t.after(()=>clearInterval(measurement))
  const [ca,cb]=await Promise.all([a,b].map(async user=>{
    const { ticket }=(await f.api('open',{},user.cookie)).json
    const auth=await user.instance.join(ticket)
    assert.equal(auth.status,200)
    const first=await user.instance.request('/',null,auth.cookie)
    assert.equal(first.status,200)
    return auth.cookie
  }))
  assert.equal((await f.api('state',null,operator)).json.admin.stats.running,2)
  assert.equal((await wb.request('/',null,ca)).status,401)
  assert.equal((await wa.request('/',null,cb)).status,401)
  const clients=await Promise.all([wa,wb].map(async (w,i)=>{
    const cookie=[ca,cb][i], origin=names[i]
    const file=join(w.data,'workspace','readme.txt')
    writeFileSync(file,'content '+i)
    const viewer=await w.request('/_vertra/deepseek',null,cookie)
    assert.equal(viewer.status,200)
    const session=await w.request('/_vertra/deepseek/session',{},cookie)
    assert.equal(session.status,204)
    assert.match(session.cookie,/^__Secure-vertra-viewer=/)
    const ws=new WebSocket('ws://127.0.0.1:'+w.port+'/api/remote.mux',{headers:{
      cookie,host:new URL(origin).host,origin}})
    await once(ws,'open')
    return {ws,file,viewer:session.cookie}
  }))
  assert.notEqual(clients[0].viewer,clients[1].viewer)
  for (const [i,{file}] of clients.entries()) assert.equal(readFileSync(file,'utf8'),'content '+i)
  sample()
  const closed=once(clients[0].ws,'close',{signal:AbortSignal.timeout(5000)})
  await f.api('logout',{},a.cookie)
  await closed
  assert.equal(clients[1].ws.readyState,WebSocket.OPEN)
  assert.equal((await wb.request('/',null,cb)).status,200)
  assert.equal((await f.api('state',null,operator)).json.admin.stats.running,1)
  clients[1].ws.close()
  sample()
  t.diagnostic('Two active sessions, peak MiB PSS including test driver '+peak+', largest worker '+workerPeak)
  assert.ok(peak>0 && peak<1536 && workerPeak>0 && workerPeak<512)
})
