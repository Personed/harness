import { createProxyServer } from 'httpxy'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { body, checkHost, closeServer, cookie, digest, fail, html, isSecret, issue, parseOrigin, secret, secure, serverFor } from './common.js'
import { runtime } from './runtime.js'

const sessionName = '__Host-harness-environment'
const safePage = (text, actions, script = '') => `<!doctype html><html lang="pt-BR">
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Meu ambiente · Harness</title><style>:root{color-scheme:dark;font:16px/1.55 system-ui;color:#eef2ff;background:#0e1219}
body{display:grid;place-items:center;margin:0;min-height:100dvh}main{max-width:435px;padding:32px}
p{color:#c2ccdb}a{display:block;padding:12px;margin:10px 0;background:#232c3b;color:white;text-align:center;
border-radius:10px;text-decoration:none}a:first-of-type{background:#375ad9;font-weight:600}</style>
<main><small>DEEPSEEK HARNESS</small><h1>Meu ambiente</h1><p>${text}</p>${actions}</main>${script}</html>`
function lockIdentity(dir, url, origin, uid, id) {
  mkdirSync(dir, { mode: 0o700, recursive: true })
  const path = join(dir, 'identity.json')
  const identity = JSON.stringify({ url, origin, uid, id })
  if (!existsSync(path)) {
    if (readdirSync(dir).length) throw Error('Unidentified worker volume')
    writeFileSync(path, identity, { mode: 0o600, flag: 'wx' })
  }
  if (readFileSync(path, 'utf8') !== identity) throw Error('Worker identity mismatch')
}
function memory() {
  try {
    const bytes = Number(readFileSync('/sys/fs/cgroup/memory.current', 'utf8'))
    const inactive = Number(/^inactive_file (\d+)$/m.exec(readFileSync('/sys/fs/cgroup/memory.stat','utf8'))?.[1] || 0)
    if (bytes > inactive) return Math.ceil((bytes - inactive) / 1048576)
  } catch {}
  return null
}

export async function worker({ portalURL, key, env, dir = resolve('data/tenant'), port = 3080, transport, interval = 5000 }) {
  if (!isSecret(key) || env.VERTRA_API_KEY || env.MULTI_ADMIN_PASSWORD || env.MULTI_ADMIN_EMAIL)
    throw Error('Use uma chave de ambiente exclusiva. Nunca configure segredos do portal no ambiente.')
  if (['portal','workspace','dsh','login.txt'].some(p => existsSync(join(dir, '..', p))))
    throw Error('Use uma aplicação nova, sem os dados do portal ou de outro Harness.')
  const send = transport || (async fields => {
    const res = await fetch(portalURL + '/internal/worker', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(6500),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(fields),
    })
    if (!res.ok) fail(403)
    return res.json()
  })
  const call = fields => send({ ...fields, checking: env.MULTI_ROLE === 'worker-check' })
  let identity, auth, connecting, stopping = false
  const sockets = new Set()
  const engine = runtime({ dir, port, onExit: () => void shutdown() })
  async function shutdown() {
    auth = undefined
    for (const socket of sockets) socket.destroy()
    sockets.clear()
    await engine.stop()
  }
  async function heartbeat() {
    if (connecting || stopping) return
    connecting = true
    try {
      const { id, uid, origin, waiting } = identity ?? await call({ action: 'identify' })
      if (waiting) {
        if (!id || parseOrigin(origin) === portalURL || (existsSync(dir) && readdirSync(dir).length)) fail(403)
        await call({ action: 'standby', id, origin })
        return
      }
      if (!id || !uid || parseOrigin(origin) === portalURL) fail(403)
      lockIdentity(dir, portalURL, origin, uid, id)
      const data = await call({ action: 'heartbeat', id, origin, rss: memory() })
      if (data.id !== id || data.uid !== uid || data.origin !== origin) fail(403)
      if (stopping) return
      identity = data
      if (!data.active) await shutdown()
    } catch {
      identity = undefined
      await shutdown()
    } finally { connecting = false }
  }
  // Verify the volume binding before the runtime creates any directory in it.
  await heartbeat()
  const report = setInterval(heartbeat, 12000)
  async function validate(current, busy) {
    if (!identity?.active || !current || auth !== current) fail(403)
    if (current.until <= Date.now()) {
      await shutdown()
      fail(403, 'Sessão encerrada. Volte ao portal.')
    }
    const { id, origin, uid } = identity
    try {
      const checked = await call({ action: 'check', origin, id, grant: current.grant, busy })
      if (checked.uid !== uid || auth !== current || !identity?.active) fail(403)
    } catch {
      if (current === auth) await shutdown()
      fail(403, 'Ambiente encerrado. Volte ao portal.')
    }
  }
  const watchdog = setInterval(() => {
    if (auth) void validate(auth, sockets.size > 0).catch(() => {})
  }, interval)
  const proxy = createProxyServer({ target: new URL('http://127.0.0.1:' + port), changeOrigin: false,
    xfwd: false, maxRedirects: 0, upgradeTimeout: 12000 })
  proxy.on('proxyRes', upstream => {
    const h = upstream.headers
    const viewer = h['set-cookie']?.filter(c => c.startsWith('__Secure-vertra-viewer='))
    if (viewer?.length) h['set-cookie'] = viewer
    else delete h['set-cookie']
    h['cache-control'] = 'private, no-store'
    h['referrer-policy'] = 'no-referrer'
    h['x-frame-options'] = 'DENY'
  })
  const homeLink = '<a href="' + portalURL + '/">Voltar ao portal</a>'
  function info(res, text, actions = homeLink, code = 200, next = false) {
    const nonce = secret()
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; style-src 'unsafe-inline'; script-src 'nonce-" + nonce + "'; base-uri 'none'; form-action 'none'")
    res.setHeader('Referrer-Policy', 'no-referrer')
    html(res, safePage(text, actions, next ? '<script nonce="' + nonce +
      '">location.replace("/_space/")</script>' : ''), code)
  }
  async function authorize(req, ws = false) {
    const current = auth, value = cookie(req, sessionName)
    if (!current || !value || digest(value) !== current.cookie) fail(401, 'Entre pelo portal.')
    if (!identity?.active) fail(403)
    const { origin } = identity
    if (ws) {
      checkHost(req, origin, true)
      if (req.headers.origin !== origin || req.headers.upgrade?.toLowerCase() !== 'websocket' ||
        (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) fail(403)
    } else secure(req, origin)
    const url = new URL(req.url, origin)
    if (url.origin !== origin || url.searchParams.has('token') || url.searchParams.has('login') ||
        url.pathname.startsWith('/pairing/') || url.pathname.startsWith('/_space/join')) fail(403)
    if (url.pathname.startsWith('/_vertra/') && !identity.remoteLogin &&
      (ws || req.method !== 'GET' || req.url !== '/_vertra/deepseek')) fail(403, 'Login remoto desativado.')
    await validate(current, true)
    return current
  }
  function prepare(req, current) {
    const viewer = req.headers.cookie?.split(';').map(v => v.trim()).find(v => /^__Secure-vertra-viewer=[\w-]{43}$/.test(v))
    req.headers.cookie = current.dshCookie + (viewer ? '; ' + viewer : '')
    for (const name of ['authorization','proxy-authorization','forwarded','x-forwarded-for','x-forwarded-host'])
      delete req.headers[name]
  }
  let redeeming = false
  const server = serverFor(async (req, res) => {
    if (!identity?.active) return info(res, 'Ambiente indisponível. Confira a ativação no portal.', homeLink, 503)
    const { origin, id, uid } = identity
    checkHost(req, origin)
    if (req.url === '/_space/join' && req.method === 'POST') {
      if (req.headers.origin !== portalURL || redeeming) fail(403)
      const form = await body(req, true)
      if (!isSecret(form.get('ticket'))) fail(403)
      redeeming = true
      try {
        const entry = await call({ action: 'redeem', id, origin, ticket: form.get('ticket') })
        if (entry.uid !== uid || !isSecret(entry.grant) || !identity?.active || stopping) fail(403)
        if (auth && auth.grant !== entry.grant) await shutdown()
        const raw = secret()
        if (auth) for (const socket of sockets) socket.destroy()
        auth = { ...entry, cookie: digest(raw) }
        issue(res, sessionName, raw, Math.max(1, Math.floor((entry.until - Date.now()) / 1000)))
        return info(res, 'Acesso confirmado.', '<a href="/_space/">Continuar</a>', 200, true)
      } finally { redeeming = false }
    }
    if (!cookie(req, sessionName)) return info(res, 'Entre na sua conta pelo portal para abrir este ambiente.', homeLink, 401)
    const current = await authorize(req)
    if (req.url === '/_vertra/deepseek' && !identity.remoteLogin)
      return info(res, 'O navegador temporário está desativado nesta instalação. Você pode configurar outro provedor em Configurações → Modelos ou pedir à administração que habilite o login do DeepSeek.',
        '<a href="/">Abrir Harness</a>' + homeLink, 403)
    if (req.url === '/_space/') {
      const login = identity.remoteLogin ? '<a href="/_vertra/deepseek">Conectar minha conta DeepSeek</a>' : ''
      return info(res, 'Seu histórico, seus modelos e seus arquivos ficam nesta instalação. ' +
        'Para liberar a vaga, volte ao portal e encerre o ambiente.', '<a href="/">Abrir Harness</a>' + login + homeLink)
    }
    current.dshCookie ??= await engine.start(origin, identity.ram)
    if (auth !== current || stopping) fail(403)
    prepare(req, current)
    await proxy.web(req, res)
  })
  server.on('upgrade', (req, socket, head) => {
    void (async () => {
      const current = await authorize(req, true)
      if (!current.dshCookie || auth !== current || stopping) fail(403)
      sockets.add(socket)
      socket.once('close', () => sockets.delete(socket))
      prepare(req, current)
      await proxy.ws(req, socket, {}, head)
    })().catch(() => {
      if (!socket.destroyed) socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    })
  })
  return { server, async close() {
    stopping = true
    clearInterval(report)
    clearInterval(watchdog)
    await Promise.all([shutdown(), closeServer(server)])
  } }
}
