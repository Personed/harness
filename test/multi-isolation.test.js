import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, people, send, site } from './multi-fixture.js'

async function context(f,user) {
  const {cookie}=await f.api('register',user)
  const index=await send(f.port,site,'/',null,cookie)
  const tag=index.text.match(/name="harness-session" content="([\da-f]+)"/)[1]
  const headers={'x-harness-session':tag,'content-type':'application/octet-stream'}
  return {cookie, headers, read:()=>f.api('workspace',null,cookie,headers),
    write:(data,version)=>f.api('workspace',data,cookie,{...headers,'x-harness-version':version})}
}

test('opaque storage is bound to the login that loaded the page, including after a cookie switch',async t=>{
  const f=await fixture(t)
  const a=await context(f,people[0])
  const b=await context(f,people[1])
  assert.equal((await a.read()).headers['x-harness-version'],'0')
  assert.equal((await a.write('project-A',0)).status,200)
  assert.equal((await b.read()).text,'')
  assert.equal((await b.write('project-B',0)).status,200)
  assert.equal((await f.api('workspace',null,b.cookie,a.headers)).status,401)
  assert.equal((await f.api('workspace','stale',b.cookie,{...a.headers,'x-harness-version':1})).status,401)
  assert.equal((await f.api('workspace',null,a.cookie,{...a.headers,'sec-fetch-site':'cross-site'})).status,403)
  await f.restart()
  assert.equal((await a.read()).text,'project-A')
  assert.equal((await b.read()).text,'project-B')
  await f.api('logout',{},a.cookie)
  assert.equal((await a.read()).status,401)
  assert.equal((await a.write('foreign',1)).status,401)
  assert.equal((await f.api('session',null,b.cookie,b.headers)).status,204)
})

test('concurrent tabs cannot overwrite a newer revision or submit a missing version',async t=>{
  const f=await fixture(t)
  const account=await context(f,people[0])
  assert.equal((await f.api('workspace','bad',account.cookie,account.headers)).status,400)
  assert.equal((await account.write('first',1)).status,409)
  assert.equal((await account.write('first',0)).status,200)
  assert.equal((await account.write('reset',0)).status,409)
  const writes=await Promise.all([account.write('new',1),account.write('conflict',1)])
  assert.deepEqual(writes.map(r=>r.status).sort(),[200,409])
  const current=await account.read()
  assert.equal(current.headers['x-harness-version'],'2')
  assert.equal(current.text,writes[0].status===200?'new':'conflict')
})

test('model transport only accepts the current session, fixed URLs and caller credentials',async t=>{
  const f=await fixture(t,{ transport:async()=>{throw Error('No request should reach a provider')} })
  const account=await context(f,people[0])
  const headers={...account.headers,'content-type':'application/json'}
  assert.equal((await f.api('model/subq',{},account.cookie)).status,401)
  assert.equal((await f.api('model/subq',{},account.cookie,headers)).status,400)
  assert.equal((await f.api('model/subq?url=https://bad.invalid',{},account.cookie,headers)).status,404)
  assert.equal((await f.api('model/arbitrary',{},account.cookie,headers)).status,404)
  assert.equal((await f.api('model/deepseek-list',{},account.cookie,headers)).status,405)
  assert.equal((await f.api('model/subq',{},account.cookie,{...headers,origin:'https://foreign.invalid'})).status,403)
})
