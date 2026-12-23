// A synthetic account in a disposable directory, never a portal login.
// Exercise the authenticated host, the socket and both installed plugins.
import { mkdtemp, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { request } from 'node:http'
import { once } from 'node:events'
import WebSocket from 'ws'
import { launch } from './host.js'
import { landlock } from './system.js'
import { prepareVolume } from './volume.js'

export async function verifyHost(isolate = landlock) {
  const base = await mkdtemp(join(tmpdir(),'dsh-check-'))
  const host='harness.example.invalid'
  const origin='https://'+host
  let engine, ws
  try {
    const volume=prepareVolume(base,randomUUID(),()=>null)
    engine=launch(volume,origin,'/_h/test/',isolate,()=>{})
    const {port,key,cookie}=await engine.ready
    const headers={host,origin,cookie,'x-harness-private':key}
    const status=(path,data,auth=true)=>new Promise((resolve,reject)=>{
      const req=request({hostname:'127.0.0.1',port,path,method:data?'POST':'GET',agent:false,
        signal:AbortSignal.timeout(9000),headers:auth?{...headers,'content-type':'application/json',
          'sec-fetch-site':'same-origin','x-harness-dreaming':'1'}:{host}},res=>{
        res.resume()
        resolve(res.statusCode)
      })
      req.on('error',reject)
      req.end(data && JSON.stringify(data))
    })
    const checks={privatePort:await status('/',null,false)===403,ui:await status('/')===200,
      dreaming:await status('/api/dreaming',{action:'list'})===200,
      viewer:await status('/_vertra/deepseek/session',{})===204}
    ws=new WebSocket('ws://127.0.0.1:'+port+'/api/remote.mux',{headers,handshakeTimeout:7000})
    await once(ws,'open')
    return {...checks,websocket:true}
  } finally {
    ws?.terminate()
    await engine?.stop()
    await rm(base,{recursive:true,force:true,maxRetries:3})
  }
}
