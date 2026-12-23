import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { unzipSync } from 'fflate'
import { admin, fixture, names, people, site, send } from './multi-fixture.js'
import { configure } from '../multi/portal.js'
import { createApp } from '../multi/provider.js'
import { digest, secret } from '../multi/common.js'

test('public signup never grants an admin role, has no launch token, and isolates identities', async t => {
  const f=await fixture(t)
  assert.equal((await f.api('login',admin,null,{origin:names[0]})).status,403)
  assert.equal((await f.api('register',{ ...people[0],password:'123' })).status,400)
  const record=await f.api('register',{ ...people[0], role:'admin',uid:'root' })
  assert.equal(record.status,200)
  assert.match(record.cookie,/^__Host-harness-account=/)
  assert.match(record.headers['set-cookie'][0],/Secure; HttpOnly; SameSite=Strict/)
  assert.equal((await f.api('register',{...people[0],email:people[0].email.toUpperCase()})).status,409)
  const state=await f.api('state',null,record.cookie)
  assert.equal(state.json.me.role,'member')
  assert.ok(!state.json.admin && !state.text.includes(admin.email))
  assert.equal((await f.api('state',null,record.cookie+'; '+record.cookie)).json.me,undefined)
  assert.equal((await f.api('admin',{action:'registration',enabled:false},record.cookie)).status,403)
  assert.equal((await f.api('open',{uid:'another'},record.cookie,{origin:names[0]})).status,403)
  assert.equal((await f.api('open',{},null)).status,401)
  assert.equal((await f.api('open',{},record.cookie)).json.state,'requested')
  assert.equal((await f.api('state',null,record.cookie,{host:'other.invalid'})).status,403)
  assert.equal((await send(f.port,site,'/data/login.txt')).status,405)
  const operator=(await f.api('login',admin)).cookie
  assert.equal((await f.api('open',{},operator)).status,403)
  await f.api('admin',{action:'registration',enabled:false},operator)
  assert.equal((await f.api('register',people[1])).status,403)
  const report=(await f.api('state',null,operator)).json.admin
  assert.equal(report.people[0].id,state.json.me.id)
  assert.equal(report.stats.total,1)
  await f.restart()
  assert.equal((await f.api('state',null,record.cookie)).json.registration,false)
  assert.equal((await f.api('state',null,record.cookie)).json.me.id,state.json.me.id)
  assert.ok(!readFileSync(join(f.dir,'account-data','portal.sqlite')).includes(Buffer.from(people[0].password)))
  const next='changed-'+people[0].password
  const changed=await f.api('password',{current:people[0].password,password:next},record.cookie)
  assert.equal(changed.status,200)
  assert.equal((await f.api('open',{},record.cookie)).status,401)
  assert.equal((await f.api('login',people[0])).status,401)
  assert.equal((await f.api('login',{email:people[0].email,password:next})).status,200)
})
test('admin suspension, revocation, FIFO, replay protection and permanent assignment', async t=>{
  const f=await fixture(t,{env:{MULTI_CONCURRENCY:'1'}})
  const {operator,accounts:[a,b]}=await f.setup()
  const adminAction=(action,uid,extra)=>f.api('admin',{action,uid,...extra},operator)
  const af=await f.api('open',{uid:b.uid},a.cookie)
  assert.equal(af.json.origin,names[0])
  const a2=await f.api('open',{},a.cookie)
  assert.equal((await a.instance.join(af.json.ticket)).status,403)
  assert.equal((await b.instance.join(a2.json.ticket)).status,403)
  assert.equal((await a.instance.join(a2.json.ticket)).status,200)
  assert.equal((await adminAction('bind',a.uid,{origin:'https://other.example'})).status,409)
  assert.equal((await f.api('open',{},b.cookie)).json.position,1)
  assert.equal((await adminAction('stop',a.uid)).status,200)
  assert.equal((await f.api('open',{},a.cookie)).json.position,2)
  const b1=await f.api('open',{},b.cookie)
  assert.equal(b1.json.origin,names[1])
  assert.equal((await adminAction('revoke',b.uid)).status,200)
  assert.equal((await b.instance.join(b1.json.ticket)).status,403)
  assert.equal((await f.api('open',{},b.cookie)).status,401)
  assert.equal((await adminAction('suspend',a.uid)).status,200)
  assert.equal((await f.api('login',people[0])).status,401)
  assert.equal((await adminAction('restore',a.uid)).status,200)
  const fresh=await f.api('login',people[0])
  assert.equal(fresh.status,200)
  assert.equal((await f.api('open',{},fresh.cookie)).json.origin,names[0])
  const publicState=await f.api('state',null,fresh.cookie)
  assert.ok(!publicState.text.includes(b.uid) && !publicState.text.includes(b.key))
  const audit=await f.api('state',null,operator)
  assert.ok(!audit.text.includes(a.key) && !audit.text.includes(b.key))
  assert.ok(audit.json.admin.events.some(e=>e.action==='admin.suspend'))
})
test('Vertra reservation is bounded, uses the worker payload only, and ambiguous failures are not retried', async t=>{
  assert.throws(()=>configure(site,{MULTI_BUDGET_MB:'1536',MULTI_WORKER_MB:'1536'}))
  assert.throws(()=>configure(site,{MULTI_PROVISION:'auto'}))
  const created=[]
  const env={VERTRA_API_KEY:'only-in-portal',MULTI_PROVISION:'auto'}
  const f=await fixture(t,{env,create:async props=>{
    created.push(props.id)
    if(created.length===2) throw Error('timeout')
    return createApp(props, async (url,opts)=>{
      assert.equal(url,'https://api.vertracloud.app/v1/apps')
      assert.equal(opts.body.get('memory'),'512')
      assert.equal(opts.body.get('subdomain'),'random')
      const params=JSON.parse(opts.body.get('envs'))
      assert.deepEqual(params.map(e=>e.key),['MULTI_ROLE','MULTI_WORKER_KEY','MULTI_PORTAL_URL'])
      const files=unzipSync(new Uint8Array(await opts.body.get('file').arrayBuffer()))
      assert.ok(files['multi/worker.js'] && files['multi/runtime.js'] && files['vertra.patch.yml'])
      assert.ok(!files['multi/portal.js'] && !Object.keys(files).some(p=>p.includes('data/') || p.startsWith('.env')))
      assert.equal(opts.headers.Authorization,'Bearer only-in-portal')
      return Response.json({response:{id:'app-1',subdomain:'amber.sp1.vertraweb.app'}},{status:202})
    })
  }})
  const operator=(await f.api('login',admin)).cookie
  for (const p of [...people,{...people[0],email:'waiting@example.test'}]) {
    const account=(await f.api('register',p)).cookie
    await f.api('open',{},account)
    await delay(250)
    await f.api('open',{},account)
  }
  const report=(await f.api('state',null,operator)).json.admin
  assert.equal(report.stats.slots,2)
  assert.equal(report.stats.free,0)
  assert.deepEqual(report.people.map(x=>x.state).sort(),['connecting','requested','review'])
  assert.equal(created.length,2)
})
test('a rotated key cannot attach to a different volume or return its previous owner to service', async t=>{
  const f=await fixture(t)
  const { operator,accounts:[a,b] }=await f.setup()
  const action=(name,uid,origin)=>f.api('admin',{action:name,uid,origin},operator)
  const opened=await f.api('open',{},a.cookie)
  const browser=await a.instance.join(opened.json.ticket)
  assert.equal(browser.status,200)
  const disabled=await a.instance.request('/_vertra/deepseek',null,browser.cookie)
  assert.equal(disabled.status,403)
  assert.match(disabled.text,/desativado/)
  assert.equal((await action('retire',a.uid,names[0])).status,409)
  assert.equal((await f.api('admin',{action:'rotate',uid:b.uid},a.cookie)).status,403)
  const change=await action('rotate',a.uid)
  const next=change.json.setup.MULTI_WORKER_KEY
  assert.notEqual(next,a.key)
  // A request racing the watchdog is rejected with 403 before teardown,
  // or 401 if the watchdog has already cleared the invalidated session.
  const denied=await a.instance.request('/',null,browser.cookie)
  assert.ok([401,403].includes(denied.status))
  assert.equal((await a.instance.request('/',null,browser.cookie)).status,401)
  const old=await send(f.port,site,'/internal/worker',{action:'identify'},null,{origin:'',authorization:'Bearer '+a.key})
  assert.equal(old.status,403)
  const mismatch=await f.launch(1,next)
  assert.equal((await mismatch.request('/')).status,503)
  assert.equal((await f.api('open',{},a.cookie)).json.state,'connecting')
  await f.launch(0,next)
  assert.equal((await f.api('open',{},a.cookie)).json.state,'ready')
  assert.equal((await f.api('state',null,b.cookie)).json.runtime.state,'ready')
  assert.equal((await action('suspend',a.uid)).status,200)
  assert.equal((await action('retire',a.uid,names[0])).status,409)
})
test('retiring a disconnected application frees capacity without recycling its hostname', async t=>{
  const f=await fixture(t)
  const op=(await f.api('login',admin)).cookie
  const uid=[]
  for (const user of people) {
    const member=await f.api('register',user)
    uid.push((await f.api('state',null,member.cookie)).json.me.id)
  }
  const action=(action,user,origin)=>f.api('admin',{action,uid:user,origin},op)
  const key=(await action('bind',uid[0],names[0])).json.setup.MULTI_WORKER_KEY
  assert.equal((await action('suspend',uid[0])).status,200)
  assert.equal((await action('retire',uid[0],names[1])).status,409)
  assert.equal((await action('retire',uid[0],names[0])).status,200)
  assert.equal((await f.api('state',null,op)).json.admin.stats.free,2)
  assert.equal((await action('bind',uid[1],names[0])).status,409)
  assert.equal((await action('bind',uid[1],names[1])).status,200)
  const stale=await send(f.port,site,'/internal/worker',{action:'identify'},null,{origin:'',authorization:'Bearer '+key})
  assert.equal(stale.status,403)
})

test('opening assigns a connected, empty application once, without an admin or API key', async t=>{
  const key=secret()
  const f=await fixture(t,{env:{MULTI_POOL:names[0]+'|'+digest(key)}})
  const op=(await f.api('login',admin)).cookie
  const report=async()=> (await f.api('state',null,op)).json.admin
  const a=(await f.api('register',people[0])).cookie
  const b=(await f.api('register',people[1])).cookie
  const state=async cookie=>(await f.api('state',null,cookie)).json.runtime
  const signal=input=>send(f.port,site,'/internal/worker',input,null,{origin:'',authorization:'Bearer '+key})
  const {id,origin}= (await signal({action:'identify'})).json
  assert.equal((await signal({action:'standby',id,origin:names[1]})).status,403)
  assert.equal((await signal({action:'standby',id,origin})).status,200)
  assert.equal((await report()).stats.mode,'pool')
  assert.equal((await report()).stats.canCreate,false)
  assert.equal((await f.api('state')).json.automatic,true)
  assert.equal((await state(a)).state,'new')
  assert.equal((await report()).standby.length,1)
  const opens=await Promise.all([f.api('open',{},a),f.api('open',{},a)])
  assert.deepEqual(opens.map(r=>r.json.state),['connecting','connecting'])
  assert.ok(opens.every(r=>!r.json.ticket))
  const worker=await f.launch(0,key)
  const entry=await f.api('open',{},a)
  assert.equal(entry.json.origin,names[0])
  assert.equal((await worker.join(entry.json.ticket)).status,200)
  assert.equal((await f.api('stop',{},a)).status,200)
  assert.equal((await f.api('open',{},b)).json.state,'requested')
  assert.equal((await state(b)).waitingForWorker,undefined)
  const summary=await report()
  assert.equal(summary.events.filter(e=>e.action==='worker.assigned').length,1)
  assert.equal(summary.people.find(u=>u.email===people[0].email).origin,names[0])
  assert.ok(!JSON.stringify(await state(b)).includes(names[0]))
})

test('pending requests survive a restart and receive only prepared applications in click order', async t=>{
  const keys=[secret(),secret()]
  const env={MULTI_POOL:names.map((n,i)=>n+'|'+digest(keys[i])).join(','),MULTI_PROVISION:'auto',
    VERTRA_API_KEY:'only-in-portal',MULTI_BUDGET_MB:'2048'}
  let creations=0
  const f=await fixture(t,{env,create:async()=>{ creations++; throw Error('unexpected purchase') }})
  const op=(await f.api('login',admin)).cookie
  const a=(await f.api('register',people[0])).cookie
  const b=(await f.api('register',people[1])).cookie
  const open=async cookie=>(await f.api('open',{},cookie)).json.state
  assert.equal(await open(b),'requested')
  assert.equal(await open(a),'requested')
  assert.equal(await open(b),'requested')
  assert.equal((await f.api('state',null,b)).json.runtime.waitingForWorker,true)
  await f.restart()
  const report=async()=> (await f.api('state',null,op)).json.admin
  const connect=async i=>{
    const signal=input=>send(f.port,site,'/internal/worker',input,null,{origin:'',authorization:'Bearer '+keys[i]})
    const {id,origin,waiting}=(await signal({action:'identify'})).json
    assert.equal(waiting,true)
    assert.equal((await signal({action:'standby',id,origin})).status,200)
  }
  await connect(1)
  assert.equal((await report()).people.find(u=>u.email===people[1].email).origin,names[1])
  assert.equal(await open(a),'requested')
  await connect(0)
  assert.equal((await report()).people.find(u=>u.email===people[0].email).origin,names[0])
  const c=(await f.api('register',{...people[0],email:'third@example.test'})).cookie
  assert.equal(await open(c),'requested')
  await f.restart()
  assert.equal((await report()).standby.length,0)
  assert.equal((await report()).stats.unallocated,1)
  assert.equal(await open(c),'requested')
  assert.equal(creations,0)
})

test('automatic assignment skips cancelled and suspended requests even with a worker in standby', async t=>{
  const key=secret()
  const f=await fixture(t,{env:{MULTI_POOL:names[0]+'|'+digest(key),MULTI_PROVISION:'auto'}})
  const op=(await f.api('login',admin)).cookie
  const a=(await f.api('register',people[0])).cookie
  const b=(await f.api('register',people[1])).cookie
  const uid=(await f.api('state',null,b)).json.me.id
  for (const cookie of [a,b]) assert.equal((await f.api('open',{},cookie)).json.state,'requested')
  assert.equal((await f.api('stop',{},a)).status,200)
  assert.equal((await f.api('admin',{action:'suspend',uid},op)).status,200)
  await f.launch(0,key)
  const report=(await f.api('state',null,op)).json.admin
  assert.equal(report.standby[0].online,true)
  assert.ok(report.people.every(u=>!u.workerId))
  assert.equal((await f.api('state',null,a)).json.runtime.state,'new')
  assert.equal((await f.api('open',{},a)).json.state,'connecting')
})

test('manual mode keeps preinstalled applications empty until an administrator approves an explicit request', async t=>{
  const keys=[secret(),secret()]
  const env={MULTI_POOL:names.map((n,i)=>n+'|'+digest(keys[i])).join(','),MULTI_PROVISION:'manual'}
  const f=await fixture(t,{env})
  const op=(await f.api('login',admin)).cookie
  const report=async()=> (await f.api('state',null,op)).json.admin
  const a=(await f.api('register',people[0])).cookie
  const uid=(await f.api('state',null,a)).json.me.id
  const approve=(who)=>f.api('admin',{action:'approve',uid},who)
  for(let i=0;i<2;i++) {
    const w=await f.launch(i,keys[i])
    assert.equal((await w.request('/')).status,503)
  }
  assert.equal((await report()).standby.filter(w=>w.online).length,2)
  assert.equal((await report()).stats.free,2)
  assert.equal((await report()).stats.unallocated,0)
  assert.equal((await approve(op)).status,409)
  assert.equal((await f.api('open',{},a)).json.state,'requested')
  assert.equal((await approve(a)).status,403)
  assert.equal((await f.api('admin',{action:'bind',uid,origin:'https://third.example'},op)).status,409)
  assert.equal((await approve(op)).status,200)
  assert.equal((await approve(op)).status,409)
  const active=await f.launch(0,keys[0])
  const entry=await f.api('open',{},a)
  assert.equal(entry.json.origin,names[0])
  assert.equal((await active.join(entry.json.ticket)).status,200)
  assert.equal((await report()).standby.length,1)
  await f.restart()
  assert.equal((await report()).standby.length,1)
  assert.equal((await report()).people[0].origin,names[0])
  assert.equal((await report()).stats.free,1)
})
test('validation environments reject production workers and public signups', async t=>{
  const key=secret(), env={MULTI_ROLE:'portal-check',MULTI_POOL:names[0]+'|'+digest(key)}
  const f=await fixture(t,{env})
  const ident=checking=>send(f.port,site,'/internal/worker',{action:'identify',checking},null,
    {origin:'',authorization:'Bearer '+key})
  assert.equal((await ident(false)).status,403)
  assert.equal((await ident(true)).json.waiting,true)
  assert.equal((await f.api('register',people[0])).status,403)
  assert.equal((await f.api('register',{...people[0],email:'first@example.invalid'})).status,200)
  assert.throws(()=>configure(site,{MULTI_POOL:env.MULTI_POOL+','+env.MULTI_POOL}))
  assert.equal(configure(site,env).auto,false)
  assert.throws(()=>configure(site,{...env,MULTI_PROVISION:'auto'}))
  assert.throws(()=>configure(site,{...env,VERTRA_API_KEY:'dev'}))
})

test('legacy provision labels start the portal and can only automate preinstalled workers', async t=>{
  const key=secret()
  const env={MULTI_PROVISION:'pool',MULTI_POOL:names[0]+'|'+digest(key)}
  const f=await fixture(t,{env})
  await f.launch(0,key)
  const account=await f.api('register',people[0])
  assert.equal((await f.api('open',{},account.cookie)).json.state,'connecting')
  assert.equal(configure(site,{MULTI_PROVISION:'legacy',VERTRA_API_KEY:'test'}).auto,false)
  assert.equal(configure(site,{...env,MULTI_ROLE:'portal-check'}).auto,false)
  assert.equal(configure(site,{...env,MULTI_PROVISION:' MANUAL '}).auto,false)
})
