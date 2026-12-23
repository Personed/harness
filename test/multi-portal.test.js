import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { admin, fixture, people, site, send } from './multi-fixture.js'

test('public signup never grants an admin role, has no launch token, and isolates identities', async t => {
  const f=await fixture(t)
  assert.equal((await f.api('login',admin,null,{origin:'https://other.example.test'})).status,403)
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
  assert.equal((await f.api('open',{uid:'another'},record.cookie,{origin:'https://other.example.test'})).status,403)
  assert.equal((await f.api('open',{},null)).status,401)
  assert.equal((await f.api('open',{},record.cookie)).status,404)
  assert.equal((await f.api('state',null,record.cookie,{host:'other.invalid'})).status,403)
  assert.equal((await send(f.port,site,'/data/portal/portal.sqlite',null,record.cookie)).status,404)
  const operator=(await f.api('login',admin)).cookie
  assert.equal((await f.api('open',{},operator)).status,404)
  await f.api('admin',{action:'registration',enabled:false},operator)
  assert.equal((await f.api('register',people[1])).status,403)
  const report=(await f.api('state',null,operator)).json.admin
  assert.equal(report.people[0].id,state.json.me.id)
  assert.equal(report.people.length,1)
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

test('suspension and revocation still invalidate active sessions, restoring a member needs no grant', async t=>{
  const f=await fixture(t)
  const operator=(await f.api('login',admin)).cookie
  const member=(await f.api('register',people[0])).cookie
  const uid=(await f.api('state',null,member)).json.me.id
  const manage=action=>f.api('admin',{action,uid},operator)
  for (const action of ['approve','create','bind','reconcile','rotate','retire'])
    assert.equal((await manage(action)).status,400)
  assert.equal((await manage('suspend')).status,200)
  assert.equal((await f.api('state',null,member)).json.me,undefined)
  assert.equal((await f.api('login',people[0])).status,401)
  await manage('restore')
  const active=(await f.api('login',people[0])).cookie
  assert.match((await send(f.port,site,'/',null,active)).headers.location,/^\/_h\//)
  await manage('revoke')
  assert.equal((await f.api('state',null,active)).json.me,undefined)
  assert.equal((await send(f.port,site,'/worker.js',null,active)).status,404)
})

test('the authenticated root opens the native profile directly even with obsolete provisioning variables',async t=>{
  const f=await fixture(t,{env:{ MULTI_ROLE:'portal', MULTI_POOL:'unused', MULTI_PROVISION:'auto',
    MULTI_WORKER_MB:'unused', VERTRA_API_KEY:'must-not-be-used' }})
  const unauth=await send(f.port,site,'/')
  assert.match(unauth.text,/id="credentials"/)
  assert.doesNotMatch(unauth.text,/Meu ambiente|id="member"|libera[cç]|capacidade|solicitar/i)
  for(const [route,person] of [['login',admin],['register',people[0]],['register',people[1]]]) {
    const auth=(await f.api(route,person)).cookie
    const page=await send(f.port,site,'/',null,auth)
    assert.equal(page.status,303)
    assert.match(page.headers.location,/^\/_h\/[a-f0-9]{24}\/$/)
    const app=await send(f.port,site,page.headers.location,null,auth)
    assert.equal(app.status,200)
    assert.match(app.text,/DeepSeek Harness/)
    assert.doesNotMatch(page.text,/portal\.js|_space|Meu ambiente/)
    assert.deepEqual(Object.keys((await f.api('state',null,auth)).json).filter(k=>k==='runtime'),[])
    assert.equal((await send(f.port,site,'/internal/worker',{},auth)).status,404)
    assert.equal((await send(f.port,site,'/worker.js',null,auth)).status,404)
    await f.api('logout',{},auth)
    assert.equal((await send(f.port,site,page.headers.location,null,auth)).headers.location,'/')
  }
})
