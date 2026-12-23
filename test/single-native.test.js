import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import WebSocket from 'ws'
import { fixture } from './single-fixture.js'
import { site, admin } from './multi-fixture.js'
import { supported } from '../multi/native.js'

function socket(f, path, cookie) {
  return new WebSocket('ws://127.0.0.1:' + f.port + path + 'api/remote.mux', {
    headers: { cookie, host: new URL(site).host, origin: site }, handshakeTimeout: 10000 })
}

test('uma aplicação hospeda dois Harness com portas privadas, arquivos e WebSockets separados',
  { skip: !supported(), timeout: 70000 }, async t => {
    const f = await fixture(t, { MULTI_ENGINE: 'native', MULTI_REMOTE_LOGIN: 'true' })
    assert.equal(f.engine, 'native')
    const { cookie: operator } = await f.api('login', admin)
    let peak = 0
    const measurement = setInterval(() => { peak = Math.max(peak, pss(process.pid)) }, 150)
    t.after(() => clearInterval(measurement))
    const [a,b] = await Promise.all([0,1].map(async i => {
      const { id, cookie } = await f.register(i)
      const { path } = (await f.api('open', {}, cookie)).json
      const app = await f.req(path, null, cookie)
      assert.equal(app.status, 200, app.text.slice(0, 100))
      assert.ok(!app.headers['set-cookie'])
      const file = join(f.dir, 'members', id, 'workspace', 'file.txt')
      writeFileSync(file, String(i))
      const ws = socket(f, path, cookie)
      await once(ws, 'open')
      const ticket = await f.req(path + '_vertra/deepseek/session', {}, cookie)
      assert.equal(ticket.status, 204)
      assert.ok(ticket.headers['set-cookie'][0].includes('Path=' + path + '_vertra/deepseek/session;'))
      return { id, path, cookie, ws, file }
    }))
    assert.notEqual(a.path, b.path)
    assert.equal(readFileSync(a.file,'utf8'), '0')
    assert.equal(readFileSync(b.file,'utf8'), '1')
    assert.equal((await f.req(b.path, null, a.cookie)).status, 403)
    assert.equal((await f.req(a.path + '?token=abc', null, a.cookie)).status, 403)
    const denied = socket(f, a.path, b.cookie)
    const [err] = await once(denied, 'error')
    assert.match(err.message, /403/)
    const closed = once(a.ws, 'close', { signal: AbortSignal.timeout(5000) })
    assert.equal((await f.api('admin', { action:'suspend', uid:a.id }, operator)).status, 200)
    await closed
    assert.equal(b.ws.readyState, WebSocket.OPEN)
    assert.equal((await f.req(b.path, null, b.cookie)).status, 200)
    assert.equal((await f.req(a.path, null, a.cookie)).status, 403)
    assert.equal((await f.api('stop', {}, b.cookie)).status, 200)
    assert.equal((await f.req(b.path, null, b.cookie)).status, 403)
    assert.equal((await f.api('state', null, operator)).json.admin.stats.running, 0)
    t.diagnostic('Pico PSS com o processo de teste e dois ambientes em MiB ' + peak)
    assert.ok(peak > 0 && peak < 1536)
  })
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
