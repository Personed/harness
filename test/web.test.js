/** Exercise the installed Harness with a temporary, keyless home. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { request } from 'node:http'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { settings } from '../proxy.js'

const host = 'harness.example.test'
const origin = 'https://' + host

test('default port matches the platform and the public URL names a single HTTPS site', () => {
  assert.deepEqual(settings({ DSH_PUBLIC_URL: origin + '/' }), { host, origin, port: 80 })
  for (const value of [
    undefined, '*', 'http://' + host, 'https://127.0.0.1', 'https://user@' + host,
    'https://*.example.test', origin + ':4433', origin + '/ui', origin + '?token=x', origin + '#x',
  ]) assert.throws(() => settings({ DSH_PUBLIC_URL: value }), /DSH_PUBLIC_URL/u)
  for (const port of ['0', '-1', '1e2', '3080', '65536']) {
    assert.throws(() => settings({ DSH_PUBLIC_URL: origin, PORT: port }), /PORT/u)
  }
})

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const { port } = probe.address()
  probe.close()
  await once(probe, 'close')
  return port
}

function send(port, path, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: '127.0.0.1', port, path, headers: { host, ...headers },
      agent: false, signal: AbortSignal.timeout(5000),
    })
    req.on('error', reject)
    req.on('upgrade', (response, socket) => {
      socket.destroy()
      resolve({ status: response.statusCode })
    })
    req.on('response', async response => {
      try {
        const chunks = []
        for await (const data of response) chunks.push(data)
        resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString() })
      } catch (error) {
        reject(error)
      }
    })
    req.end()
  })
}

function upgrade(port, headers) {
  return send(port, '/api/remote.mux', {
    origin, connection: 'Upgrade', upgrade: 'websocket',
    'sec-websocket-version': '13', 'sec-websocket-key': randomBytes(16).toString('base64'),
    ...headers,
  })
}

async function runHarness(cwd, port, check) {
  const child = spawn(process.execPath, [join(import.meta.dirname, '..', 'standalone.js')], {
    cwd, env: { PATH: process.env.PATH, HOME: cwd, DSH_PUBLIC_URL: origin, PORT: String(port) },
  })
  const exit = once(child, 'exit')
  let output = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { output += chunk })
  const login = join(cwd, 'data', 'login.txt')
  let token
  try {
    await Promise.race([
      once(child.stdout, 'data', { signal: AbortSignal.timeout(45_000) }),
      exit.then(() => { throw new Error('Harness stopped before readiness') }),
    ])
    assert.ok(output.includes('Harness ready'))
    token = readFileSync(login, 'utf8').trim()
    assert.equal(statSync(login).mode & 0o777, 0o600)
    assert.equal(token.length, 43)
    await check(token)
  } finally {
    child.kill('SIGTERM')
    const [code] = await exit
    assert.equal(code, 0)
    assert.ok(!existsSync(login))
    assert.ok(!output.includes('?token=') && !output.includes(token))
  }
}

test('real Web login, WebSocket upgrade and signed session across a restart', async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'harness-web-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const port = await freePort()
  let cookie
  let first
  await runHarness(cwd, port, async token => {
    first = token
    const health = await send(port, '/healthz', { host: '127.0.0.1' })
    assert.equal(health.status, 200)
    assert.equal(health.body, 'ok\n')
    assert.equal((await send(port, '/data/login.txt')).status, 404)
    assert.equal((await send(port, '/_vertra/deepseek')).status, 401)
    const entry = await send(port, '/')
    assert.equal(entry.status, 401)
    assert.match(entry.body, /id="vertra-sign-in" type="submit">Entrar com DeepSeek/)
    assert.match(entry.body, /Abrir apenas o Harness/)
    const external = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
    const landing = await send(port, '/', external)
    assert.equal(landing.status, 200)
    assert.match(landing.body, /href="\/">Abrir o Harness/)
    assert.doesNotMatch(landing.body, /<form|<input|<script|data-ticket/)
    assert.ok(!landing.headers['set-cookie'] && !landing.body.includes(token))
    assert.equal((await send(port, '/_vertra/deepseek', external)).status, 403)
    assert.equal((await send(port, '/', { ...external, 'sec-fetch-dest': 'iframe' })).status, 403)
    const invalidLink = await send(port, '/?token=invalid', external)
    assert.equal(invalidLink.status, 401)
    assert.ok(!invalidLink.headers['set-cookie'])
    assert.equal((await send(port, '/?token=invalid')).status, 401)
    assert.equal((await send(port, '/api/remote.mux')).status, 401)
    assert.equal((await upgrade(port)).status, 401)
    assert.equal((await send(port, '/', { host: 'localhost' })).status, 403)
    assert.equal((await send(port, '/', { 'x-forwarded-proto': 'http' })).status, 403)
    assert.equal((await send(port, '/', { 'x-forwarded-proto': 'wss' })).status, 403)
    const login = await send(port, '/?token=' + token, { 'x-forwarded-proto': 'https' })
    assert.equal(login.status, 303)
    assert.equal(login.headers.location, './')
    assert.match(login.headers['cache-control'], /no-store/u)
    const [setCookie] = login.headers['set-cookie']
    for (const flag of ['HttpOnly', 'SameSite=Strict', 'Secure']) assert.ok(setCookie.includes('; ' + flag))
    cookie = setCookie.split(';')[0]
    const viewer = await send(port, '/_vertra/deepseek', { cookie })
    assert.equal(viewer.status, 200)
    assert.match(viewer.body, /Abrir navegador temporário/)
    assert.match(viewer.headers['content-security-policy'], /frame-ancestors 'none'/)
    assert.match(viewer.headers['cache-control'], /no-store/)
    assert.ok(!viewer.body.includes(token))
    const page = await send(port, '/', { cookie })
    assert.equal(page.status, 200)
    assert.ok(!page.body.includes(token))
    const foreign = { origin: 'https://another.example.test', cookie }
    assert.equal((await send(port, '/', foreign)).status, 403)
    assert.equal((await upgrade(port, foreign)).status, 403)
    assert.equal((await upgrade(port, { cookie, host: 'localhost' })).status, 403)
    assert.equal((await upgrade(port, { cookie, 'x-forwarded-proto': 'ws' })).status, 403)
    assert.equal((await upgrade(port, { cookie, 'x-forwarded-proto': 'wss', upgrade: 'other' })).status, 403)
    assert.equal((await upgrade(port, { cookie, 'x-forwarded-proto': 'wss' })).status, 101)
    assert.equal((await upgrade(port, { cookie })).status, 101)
  })
  await runHarness(cwd, port, async token => {
    assert.ok(token !== first)
    assert.equal((await send(port, '/?token=' + first)).status, 401)
    assert.equal((await send(port, '/', { cookie })).status, 200)
  })
})
