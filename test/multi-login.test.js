import assert from 'node:assert/strict'
import {test} from 'node:test'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import WebSocket from 'ws'
import {callback} from '../login/return.js'
import {bubblewrap} from '../multi/native/namespaces.js'
import {root} from '../multi/native/system.js'
import {fixture,site,people,send} from './multi-fixture.js'

test('callback accepts exactly one code and state for its own DSH port',()=>{
  const expected='http://127.0.0.1:32801'
  const url=expected+'/oauth/callback?code=example&state=state'
  assert.equal(callback(url,expected),'code=example&state=state')
  for (const bad of [url+'&code=test',url+'#x',url.replace('32801','32802'),url.replace('/oauth/','/fake/'),
    url.replace('127.0.0.1','example.test'),url.replace('code=', 'missing='),url.replace('http://','http://x@')])
    assert.equal(callback(bad,expected),undefined)
})

test('a browser return completes the real DSH authorization only for the initiating account', {timeout:30000},async t=>{
  let init,exchanges=0
  const provider=createServer(async(req,res)=>{
    let text=''
    for await(const part of req)text+=part
    const body=text?JSON.parse(text):{}
    const reply=data=>res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({code:0,data:{biz_code:0,biz_data:data}}))
    if(req.url.endsWith('/auth_init')){
      init=body
      return reply({authorize_url:issuer+'/dsh/authorize?test=1',authorize_id:'fixture',expires_in:100})
    }
    if(req.url.endsWith('/auth_exchange')){
      assert.equal(body.redirect_uri,init.redirect_uri)
      assert.equal(body.code,'test')
      exchanges++
      return reply({user:null,token:'local-fixture',authorized_url:issuer+'/dsh/authorized'})
    }
    if(req.url.endsWith('/models')) return res.writeHead(200,{'content-type':'application/json'}).end('{"object":"list","data":[]}')
    return reply(null)
  })
  provider.listen(0,'127.0.0.1')
  await once(provider,'listening')
  t.after(()=>{provider.close();provider.closeAllConnections()})
  const issuer='http://127.0.0.1:'+provider.address().port
  const f=await fixture(t,{isolate(volume,command){
    const i=command.indexOf('--patch')+1
    const patch=readFileSync(command[i],'utf8').replace('./login/host.js',join(volume,'auth.mjs')).replace('./dreaming/',root+'/dreaming/')
    writeFileSync(join(volume,'auth.mjs'),[
      'import { install,inject } from "'+root+'/login/host.js"',
      'import { localLogin } from "'+root+'/login/return.js"',
      'export {inject}',
      'export function apply(ctx){install(ctx,{origin:"'+site+'",issuer:"'+issuer+'",launch:localLogin})}',
    ].join('\n'))
    command[i]=join(volume,'test.patch.yml')
    writeFileSync(command[i],patch+[
      '- id: deepseek-account','  config:', '    allowLoopbackHttp: true',
      '    platformOrigin: '+issuer,'    inferenceOrigin: '+issuer,'    harnessOrigin: '+issuer,
      '- id: llm-deepseek-account','  config:','    baseURL: '+issuer,'',
    ].join('\n'))
    return bubblewrap(volume,command)
  }})
  const {cookie}=await f.api('register',people[0])
  const path=(await send(f.port,site,'/',null,cookie)).headers.location+'_vertra/deepseek'
  const view=await send(f.port,site,path,null,cookie)
  assert.equal(view.status,200)
  assert.match(view.text,/Endereço de retorno/)
  const ticket=await send(f.port,site,path+'/session',{},cookie)
  assert.equal(ticket.status,204)
  const ws=new WebSocket('ws://127.0.0.1:'+f.port+path+'/session',{headers:{
    host:new URL(site).host,origin:site,cookie:cookie+'; '+ticket.cookie}})
  const states=[]
  ws.on('message',data=>{
    const msg=JSON.parse(data)
    states.push(msg.status)
    if(msg.status==='authorize') {
      assert.equal(msg.url,issuer+'/dsh/authorize?test=1')
      ws.send(JSON.stringify({type:'return',value:init.redirect_uri+'?code=test&state=wrong'}))
    }
    if(msg.status==='invalid' && states.filter(s=>s==='invalid').length===1) {
      assert.equal(exchanges,0)
      ws.send(JSON.stringify({type:'return',value:init.redirect_uri+'?code=test&state='+init.state}))
    }
  })
  await once(ws,'close',{signal:AbortSignal.timeout(13000)})
  assert.equal(states.at(-1),'connected',states.join(','))
  assert.equal(exchanges,1)
})
