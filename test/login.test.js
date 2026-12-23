import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import WebSocket from 'ws'
import { localApp, origin, host, until } from './local-app.js'
import { route, platform } from '../login/paths.js'
import { runSession, validStart } from '../login/session.js'
import { headroomMiB } from '../login/memory.js'

function open(app, ticket, cookie = app.cookie, from = origin, protocols = []) {
  const ws = new WebSocket('ws://127.0.0.1:' + app.port + route + '/session', protocols, {
    headers: { host, cookie: [cookie, ticket].filter(Boolean).join('; '), ...(from ? {origin: from} : {}) }, handshakeTimeout: 5000,
  })
  const statuses = []
  let frames = 0
  const response = new Promise(resolve => {
    ws.on('unexpected-response', (_, res) => { res.resume(); resolve(res.statusCode) })
    ws.on('open', () => resolve(101))
    ws.on('error', () => resolve(0))
  })
  ws.on('message', (data, binary) => {
    if (binary) {
      assert.equal(data.readUInt16BE(), 0xffd8)
      frames++
    } else statuses.push(JSON.parse(data).status)
  })
  const closed = new Promise(resolve => ws.once('close', resolve))
  return { ws, response, statuses, closed, get frames() { return frames },
    async waitFrame() {
      try { await until(() => frames > 0 || ws.readyState === 3) } catch {}
      assert.ok(frames, 'No frames, states ' + statuses.join(', '))
    },
    approve() {
      for (const type of ['down', 'up']) ws.send(JSON.stringify({ type, x: 90, y: 70 }))
    },
  }
}

test('only the official authorization path is accepted', () => {
  assert.equal(validStart(platform + '/dsh/authorize?id=ok', platform), true)
  for (const u of ['http://platform.deepseek.com', 'https://platform.deepseek.com.example',
    'https://user@platform.deepseek.com', 'https://127.0.0.1:3080']) {
    assert.equal(validStart(u + '/dsh/authorize', platform), false)
  }
  for (const path of ['/dsh/authorized', '/dsh/authorize#wrong', '/other']) {
    assert.equal(validStart(platform + path, platform), false)
  }
})

test('memory pressure prevents launch or closes only the active browser', { timeout: 5000 }, async () => {
  const cgroup = { max: '1073741824', current: '1006632960', stat: 'file 0\ninactive_file 268435456\n' }
  assert.equal(headroomMiB(name => cgroup[name]), 320)
  for (const initial of [220, 500]) {
    let free = initial, cancelled = 0, closed = 0, status
    const ws = Object.assign(new EventEmitter(), {
      readyState: 1, send: data => { status = JSON.parse(data).status }, close() {}, terminate() {},
    })
    const account = {
      getState: async () => ({ links: { usageUrl: platform + '/usage' } }),
      startSignIn: async () => ({ attempt: { id: 1 } }),
      async *watch(signal) {
        yield { state: { attempt: { id: 1, phase: 'waiting-browser', authorizeUrl: platform + '/dsh/authorize' } } }
        if (!signal.aborted) await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
      },
      async cancelSignIn(id) { assert.equal(id, 1); cancelled++ },
    }
    await runSession({
      account, issuer: platform, loopback: 'http://127.0.0.1:3080', ws, timeout: 3500,
      signal: new AbortController().signal, headroom: () => free,
      launch() { free = 65; return { close() { closed++ } } },
    })
    assert.equal(status, 'memory')
    assert.equal(closed, initial === 500 ? 1 : 0)
    assert.equal(cancelled, closed)
  }
})

test('explicit cancellation and expiry discard the profile and allow a fresh login', { timeout: 40000 }, async t => {
  const app = await localApp(t, { timeout: 4000 })
  for (const reason of ['cancelled', 'expired']) {
    const attempt = open(app, await app.ticket())
    await attempt.waitFrame()
    if (reason === 'cancelled') attempt.ws.send(JSON.stringify({ type: 'cancel' }))
    await attempt.closed
    assert.equal(attempt.statuses.at(-1), reason)
    assert.equal(app.counts.exchange, 0)
    assert.deepEqual(app.profiles(), [])
  }
  await until(() => app.counts.cancel === 2)
})

test('private browser, admission, cancellation and a real DSH exchange against a local provider', { timeout: 80000 }, async t => {
  const app = await localApp(t)
  const ticket = await app.ticket()
  const concurrent = await app.ticket()
  for (const [cookie, from] of [['', origin],[app.cookie,'https://other.example'],[app.cookie,null],[await app.login(),origin]]) {
    assert.ok([401,403].includes(await open(app, ticket, cookie, from).response))
  }
  assert.equal(await open(app, '').response, 403)
  assert.equal(await open(app, '__Secure-vertra-viewer=' + 'a'.repeat(43)).response, 403)
  assert.equal(await open(app, ticket + '; ' + ticket).response, 403)
  assert.equal(await open(app, ticket, app.cookie + '; ' + app.cookie).response, 403)
  assert.equal(await open(app, ticket, app.cookie, origin, ['vertra.v1', 'legacy']).response, 400)
  const first = open(app, ticket)
  assert.equal(await first.response, 101)
  await first.waitFrame()
  assert.equal(await open(app, ticket).response, 403)
  assert.equal(await open(app, concurrent).response, 409)
  const busy = await app.send(route + '/session', app.cookie, 'POST')
  assert.equal(busy.status, 409)
  assert.ok(!busy.headers['set-cookie'])
  first.ws.close()
  await until(() => app.counts.cancel === 1 && !app.profiles().length)
  assert.equal(app.counts.exchange, 0)
  for (const [mode, expected] of [['403','denied'],['external','navigation'],['wrong-state','network']]) {
    app.setMode(mode)
    const attempt = open(app, await app.ticket())
    assert.equal(await attempt.response, 101)
    if (mode === 'wrong-state') { await attempt.waitFrame(); attempt.approve() }
    await attempt.closed
    assert.equal(attempt.statuses.at(-1), expected, JSON.stringify(attempt.statuses))
    assert.equal(app.counts.exchange, 0)
    assert.equal(app.counts.outside, 0)
    assert.deepEqual(app.profiles(), [])
  }
  app.setMode('normal')
  const login = open(app, await app.ticket())
  await login.waitFrame()
  login.approve()
  await login.closed
  assert.equal(login.statuses.at(-1), 'connected', JSON.stringify(login.statuses))
  assert.equal(app.counts.exchange, 1)
  assert.deepEqual(app.profiles(), [])
  await app.stop()
  await app.start()
  const known = open(app, await app.ticket())
  await known.closed
  assert.deepEqual(known.statuses, ['connected'])
  assert.equal(app.counts.exchange, 1)
  assert.ok(!app.output.includes(app.token))
  assert.doesNotMatch(app.output, /test=auth-only|mock-grant-local|unused-test|code_verifier/)
})

test('viewer ticket requires an explicit owner POST and stays out of the page and logs', async t => {
  const app = await localApp(t)
  const page = await app.send(route, app.cookie)
  assert.equal(page.status, 200)
  assert.doesNotMatch(page.body, /data-ticket|__Secure-vertra-viewer/)
  const path = route + '/session'
  for (const [cookie, method, from] of [
    ['', 'POST', origin], [app.cookie, 'GET', origin], [app.cookie, 'POST', null],
    [app.cookie, 'POST', 'https://other.example'],
  ]) {
    const res = await app.send(path, cookie, method, from)
    assert.ok([401, 403].includes(res.status))
    assert.ok(!res.headers['set-cookie'])
  }
  const res = await app.send(path, 'edge=initial; ' + app.cookie, 'POST')
  assert.equal(res.status, 204)
  assert.equal(res.body, '')
  assert.match(res.headers['cache-control'], /no-store/)
  const issued = res.headers['set-cookie'][0]
  const [ticket, ...flags] = issued.split('; ')
  assert.ok(/^__Secure-vertra-viewer=[\w-]{43}$/.test(ticket))
  for (const flag of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=' + path, 'Max-Age=120']) {
    assert.ok(flags.includes(flag), flag)
  }
  assert.ok(!app.output.includes(ticket.split('=')[1]))
  assert.equal(app.counts.init, 0)
})
