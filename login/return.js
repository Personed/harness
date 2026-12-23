// Loaded before webserver startup removes the private request key. It never
// leaves this process or travels to a client or provider.
import { request } from 'node:http'
const key=process.env.HARNESS_PRIVATE_KEY

// DSH accepts only an exact loopback origin. Pass the two values to its own
// callback and keep the built-in attempt, PKCE, state and expiry validation.
export function callback(value, loopback) {
  if (typeof value!=='string' || value.length>1800 || !/^http:\/\/127\.0\.0\.1:\d+$/.test(loopback)) return
  const url=URL.parse(value)
  if (!url || url.origin!==loopback || url.pathname!=='/oauth/callback' || url.hash || url.username ||
      url.password || url.searchParams.size!==2 || !url.searchParams.get('code') ||
      !url.searchParams.get('state')) return
  return url.searchParams.toString()
}

export function localLogin({url, loopback, signal, end, notify}) {
  let busy=false
  notify('authorize',{url})
  return {
    input(event) {
      if (busy || signal.aborted || event?.type!=='return') return
      const query=callback(event.value,loopback)
      if (!query) return notify('invalid')
      busy=true
      const req=request({hostname:'127.0.0.1',port:Number(new URL(loopback).port),method:'GET',
        path:'/oauth/callback?'+query,headers:key?{'x-harness-private':key}:{},
        agent:false,signal:AbortSignal.any([signal,AbortSignal.timeout(25000)])},res=>{
        res.resume()
        if (res.statusCode===400) {
          busy=false
          notify('invalid')
        } else if (![200,204,302,303].includes(res.statusCode)) end('failed')
      })
      req.on('error',()=>{if(!signal.aborted) end('failed')})
      req.end()
    },
    close() {},
  }
}
