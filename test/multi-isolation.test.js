import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import WebSocket from 'ws'
import { fixture, admin, people, send, site } from './multi-fixture.js'
import { prepareVolume } from '../multi/native/volume.js'
import { verifyHost } from '../multi/native/verify.js'
import { bubblewrap } from '../multi/native/namespaces.js'

function connect(f,path,cookie,origin=site) {
  return new WebSocket('ws://127.0.0.1:'+f.port+path+'api/remote.mux',{
    headers:{cookie,host:new URL(site).host,origin},handshakeTimeout:10000})
}
test('real DSH protects the loopback listener and loads both host plugins',async()=>{
  assert.deepEqual(await verifyHost(bubblewrap),{privatePort:true,ui:true,dreaming:true,viewer:true,websocket:true})
})
test('two direct logins keep files, plugin tickets and WebSockets separate', {timeout:70000},async t=>{
  const f=await fixture(t)
  const operator=(await f.api('login',admin)).cookie
  const req=(...args)=>send(f.port,site,...args)
  const [a,b]=await Promise.all(people.map(async (person,i)=>{
    const {cookie}=await f.api('register',person)
    const {id}=(await f.api('state',null,cookie)).json.me
    const path=(await req('/',null,cookie)).headers.location
    const app=await req(path,null,cookie)
    assert.equal(app.status,200)
    assert.ok(!app.headers['set-cookie'])
    const file=join(f.dir,'members',id,'workspace','file.txt')
    writeFileSync(file,String(i))
    const ws=connect(f,path,cookie)
    await once(ws,'open')
    const ticket=await req(path+'_vertra/deepseek/session',{},cookie)
    assert.equal(ticket.status,204)
    assert.ok(ticket.headers['set-cookie'][0].includes('Path='+path+'_vertra/deepseek/session;'))
    const dreaming=await req(path+'api/dreaming',{action:'list'},cookie,{'x-harness-dreaming':'1','sec-fetch-site':'same-origin'})
    assert.equal(dreaming.status,200)
    return {id,path,cookie,ws,file}
  }))
  assert.notEqual(a.path,b.path)
  assert.equal(readFileSync(a.file,'utf8'),'0')
  assert.equal(readFileSync(b.file,'utf8'),'1')
  for (const bad of [b.path,a.path+'?token=abc',a.path+'?login=1',a.path+'pairing/foo',a.path+'/url'])
    assert.equal((await req(bad,null,a.cookie)).status,403)
  assert.equal((await req(a.path,null,a.cookie,{'service-worker':'script'})).status,403)
  for (const denied of [connect(f,a.path,b.cookie),connect(f,a.path,a.cookie,'https://other.example')]) {
    const [err]=await once(denied,'error')
    assert.match(err.message,/403/)
  }
  const closed=once(a.ws,'close',{signal:AbortSignal.timeout(5000)})
  await f.api('admin',{action:'suspend',uid:a.id},operator)
  await closed
  assert.equal(b.ws.readyState,WebSocket.OPEN)
  assert.equal((await req(b.path,null,b.cookie)).status,200)
  assert.equal((await req(a.path,null,a.cookie)).headers.location,'/')
  const loggedOut=once(b.ws,'close',{signal:AbortSignal.timeout(5000)})
  await f.api('logout',{},b.cookie)
  await loggedOut
  await f.restart()
  const next=(await f.api('login',people[1])).cookie
  assert.equal((await req(b.path,null,next)).status,200)
  assert.equal(readFileSync(b.file,'utf8'),'1')
})

const file = text => ({data:Buffer.from(text).toString('base64'),mode:0o600})
const image = contents => gzipSync(JSON.stringify(contents))
test('upgrade restores a prior browser snapshot once without changing the database copy',async t=>{
  const f=await fixture(t)
  const {cookie}=await f.api('register',people[0])
  const {id}=(await f.api('state',null,cookie)).json.me
  const history=image([['workspace/notes',{data:null}],['workspace/notes/my.txt',file('saved')],
    ['home/cordis.patch.yml',file('skip')],['home/settings.json',file('"/dsh/workspace"')]])
  const db=new DatabaseSync(join(f.dir,'account-data','portal.sqlite'))
  try{
    db.prepare('INSERT INTO workspaces VALUES(?,1,?)').run(id,history)
    const path=(await send(f.port,site,'/',null,cookie)).headers.location
    assert.equal((await send(f.port,site,path,null,cookie)).status,200)
    const volume=join(f.dir,'members',id)
    const name=join(volume,'workspace/notes/my.txt')
    assert.equal(readFileSync(name,'utf8'),'saved')
    assert.equal(JSON.parse(readFileSync(join(volume,'dsh/settings.json'),'utf8')),join(volume,'workspace'))
    writeFileSync(name,'changed')
    await f.restart()
    assert.equal((await send(f.port,site,path,null,cookie)).status,200)
    assert.equal(readFileSync(name,'utf8'),'changed')
    assert.ok(history.equals(db.prepare('SELECT image FROM workspaces WHERE uid=?').get(id).image))
  } finally {db.close()}
})
test('no relative traversal, external files, devices or partially imported volumes',async t=>{
  const f=await fixture(t)
  const base=join(f.dir,'members')
  for(const key of ['home/../foo','workspace/../../outside','workspace//x','/tmp/f','home/a\\q','home/.','other/file']) {
    assert.throws(()=>prepareVolume(base,randomUUID(),()=>image([[key,file('bad')]])))
  }
  assert.throws(()=>prepareVolume(base,'../outside',()=>null))
  assert.deepEqual(readdirSync(base),[])
  assert.ok(!existsSync(join(f.dir,'outside')))
})
