/** Real Web Host and browser, local OAuth test double. No production code reads test switches. */
import { createServer, request } from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { route } from '../login/paths.js'

export const host = 'harness.example.test'
export const origin = 'https://' + host
const root = resolve(import.meta.dirname, '..')
const moduleUrl = name => pathToFileURL(join(root, 'login', name + '.js')).href

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

export async function localApp(t, { timeout = 30000, extraPatch = '', extraEnv = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'vertra-check-'))
  const counts = { init: 0, cancel: 0, exchange: 0, models: 0, outside: 0 }
  let child, init, exit, output = '', mode = 'normal'
  const platform = createServer(async (req, res) => {
    const pathname = new URL(req.url, issuer).pathname
    let raw = ''
    for await (const chunk of req) raw += chunk
    const body = raw ? JSON.parse(raw) : {}
    const reply = data => res.writeHead(200, { 'content-type': 'application/json' })
      .end(JSON.stringify({ code: 0, data: { biz_code: 0, biz_data: data } }))
    if (pathname.endsWith('/auth_init')) {
      if (body.redirect_uri !== 'http://127.0.0.1:3080/oauth/callback' || body.login_source !== 'web' ||
          body.code_challenge_method !== 'S256') return res.writeHead(400).end()
      counts.init++
      init = body
      return reply({ authorize_url: issuer + '/dsh/authorize?test=auth-only', authorize_id: 'demo', expires_in: 90 })
    }
    if (pathname.endsWith('/auth_cancel')) { counts.cancel++; return reply(null) }
    if (pathname === '/dsh/authorize') {
      if (mode === '403') return res.writeHead(403).end()
      if (mode === 'keyboard') {
        return res.writeHead(200, { 'content-type': 'text/html' }).end(
          '<title>Local keyboard test</title><style>input{width:350px;height:180px}</style>' +
          '<input aria-label="Type the test word"><script>document.onkeydown = e => {' +
          'if(e.key==="Enter" && e.target.value==="Harness42")location.assign("/allow")}</script>')
      }
      if (mode === 'external') return res.writeHead(302, {location: 'http://127.0.0.1:' + trapPort + '/blocked'}).end()
      return res.writeHead(200, { 'content-type': 'text/html' }).end(
        '<title>Local simulation</title><style>body{background:#ddeaff}button{width:350px;height:180px}</style>' +
        '<button onclick="location.assign(\'/allow\')">Approve local simulation</button>')
    }
    if (pathname === '/allow') {
      const state = mode === 'wrong-state' ? 'wrong' : init.state
      return res.writeHead(302, { location: init.redirect_uri + '?code=unused-test&state=' + state }).end()
    }
    if (pathname.endsWith('/auth_exchange')) {
      if (body.code !== 'unused-test' || body.redirect_uri !== init.redirect_uri ||
          createHash('sha256').update(body.code_verifier).digest('base64url') !== init.code_challenge) {
        return res.writeHead(400).end()
      }
      counts.exchange++
      return reply({ user: null, token: 'mock-grant-local', authorized_url: issuer + '/dsh/authorized' })
    }
    if (pathname === '/models' && req.headers['x-dsh-auth-token'] === 'mock-grant-local') {
      counts.models++
      return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({
        object: 'list', data: [{ id: 'deepseek-flash', object: 'model', owned_by: 'deepseek' }],
      }))
    }
    if (pathname.endsWith('/current')) return reply({ id: 'local', email: '', id_profile: { name: 'Test account', picture: null } })
    if (pathname.endsWith('/get_user_summary')) return reply({ normal_wallets: [], bonus_wallets: [] })
    if (pathname.endsWith('/list')) return reply({ notifications: [], next_poll_after: 600 })
    return reply(null)
  })
  const trap = createServer((_, res) => { counts.outside++; res.end('blocked') })
  const trapPort = await listen(trap)
  const issuer = 'http://127.0.0.1:' + await listen(platform)
  const probe = createServer()
  const port = await listen(probe)
  await new Promise(done => probe.close(done))
  async function stop() {
    if (child?.exitCode === null) { child.kill('SIGTERM'); await exit }
  }
  t.after(async () => {
    await stop()
    for (const server of [platform, trap]) { server.close(); server.closeAllConnections() }
    rmSync(dir, { recursive: true, force: true })
  })
  symlinkSync(join(root,'dreaming'), join(dir,'dreaming'), 'dir')
  symlinkSync(join(root,'node_modules'), join(dir, 'node_modules'), 'dir')
  for (const path of ['standalone.js', 'proxy.js', 'package.json']) copyFileSync(join(root, path), join(dir, path))
  writeFileSync(join(dir, 'test-worker.js'), 'import { serve } from "' + moduleUrl('browser') + '"\nserve("' + issuer + '")\n')
  writeFileSync(join(dir, 'test-host.js'), [
    'import { install, inject } from "' + moduleUrl('host') + '"',
    'import { launchViewer } from "' + moduleUrl('viewer') + '"',
    'export { inject }',
    'export function apply(ctx) { install(ctx, {origin: "' + origin + '", issuer: "' + issuer + '",',
    ' timeout: ' + timeout + ', launch: options => launchViewer(options, new URL("./test-worker.js", import.meta.url)) }) }',
  ].join('\n'))
  writeFileSync(join(dir, 'vertra.patch.yml'), readFileSync(join(root, 'vertra.patch.yml'), 'utf8')
    .replace('./login/host.js', './test-host.js') + [
      '- id: deepseek-account','  config:', '    allowLoopbackHttp: true',
      '    platformOrigin: ' + issuer, '    inferenceOrigin: ' + issuer, '    harnessOrigin: ' + issuer,
      '- id: llm-deepseek-account', '  config:', '    baseURL: ' + issuer, '',
    ].join('\n') + extraPatch)
  async function start() {
    child = spawn(process.execPath, [join(dir, 'standalone.js')], { cwd: dir, env: {
      ...extraEnv, HOME: dir, TMPDIR: dir, PORT: String(port), DSH_PUBLIC_URL: origin, PATH: process.env.PATH,
    } })
    exit = once(child, 'exit')
    for (const s of [child.stdout, child.stderr]) s.on('data', chunk => { output += chunk })
    await Promise.race([
      once(child.stdout, 'data', { signal: AbortSignal.timeout(35000) }),
      exit.then(() => { throw Error('Host stopped before ready') }),
    ])
  }
  await start()
  function send(path, cookie, method = 'GET', from = origin) {
    return new Promise((resolve, reject) => {
      request({ hostname: '127.0.0.1', port, path, method, agent: false, headers: {
        host, ...(cookie ? { cookie } : {}), ...(method === 'POST' && from ? { origin: from } : {}),
      } },
        async res => {
          let body = ''
          for await (const data of res) body += data
          resolve({ status: res.statusCode, body, headers: res.headers })
        }).on('error', reject).end()
    })
  }
  const token = readFileSync(join(dir, 'data/login.txt'), 'utf8').trim()
  async function login() { return (await send('/?token=' + token)).headers['set-cookie'][0].split(';')[0] }
  const cookie = await login()
  return { port, dir, counts, issuer, token, cookie, login, start, stop, send,
    setMode(value) { mode = value },
    get output() { return output },
    get pid() { return child.pid },
    async ticket(owner = cookie) {
      const res = await send(route + '/session', owner, 'POST')
      const ticket = res.headers['set-cookie']?.[0]?.split(';')[0]
      if (res.status !== 204 || !ticket) throw Error('Viewer HTTP ' + res.status)
      return ticket
    },
    profiles: () => readdirSync(dir).filter(f => f.startsWith('vertra-view-')),
  }
}

export async function until(condition) {
  for (let i = 0; i < 90; i++) {
    if (await condition()) return
    await delay(100)
  }
  throw Error('Condition did not settle')
}
