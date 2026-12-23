import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { accounts, limiter, normalize, sid, ttl } from './store.js'
import { broker } from './broker.js'
import { provider } from './provider.js'
import { body, checkHost, closeServer, cookie, digest, fail, html, integer, isSecret, issue, json, parseOrigin, secret, secure, serverFor } from './common.js'

const assets = new Map([['/', 'index.html', 'text/html'], ['/portal.js', 'portal.js', 'text/javascript'],
  ['/portal.css', 'portal.css', 'text/css']].map(([route, path, type]) =>
  [route, [readFileSync(new URL('public/' + path, import.meta.url)), type + '; charset=utf-8']]))

export function configure(origin, env) {
  const ram = integer(env.MULTI_WORKER_MB, 512, 512, 8192)
  const budget = integer(env.MULTI_BUDGET_MB, 1536, 1024, 102400)
  const slots = Math.floor((budget - 512) / ram)
  if (!slots) throw Error('Memória insuficiente para portal e ambiente.')
  const limit = integer(env.MULTI_CONCURRENCY, Math.min(2, slots), 1, slots)
  const apiKey = env.VERTRA_API_KEY
  const remoteLogin = env.MULTI_REMOTE_LOGIN === 'true'
  const checking = env.MULTI_ROLE === 'portal-check'
  const pool = new Map(), domains = new Set([origin])
  // MULTI_POOL contains public origins and key hashes only, never worker keys.
  for (const entry of (env.MULTI_POOL || '').split(',').filter(Boolean)) {
    const [url, hash, ...extra] = entry.trim().split('|')
    const host = parseOrigin(url)
    if (extra.length || !/^[a-f0-9]{64}$/.test(hash) || pool.has(hash) || domains.has(host) || pool.size >= slots)
      throw Error('Configuração MULTI_POOL inválida.')
    pool.set(hash, { id: secret(), origin: host, ram, seen: 0 })
    domains.add(host)
  }
  const provision = env.MULTI_PROVISION || (pool.size && !checking ? 'auto' : 'manual')
  if (!['auto', 'manual'].includes(provision)) throw Error('Use MULTI_PROVISION=auto ou manual.')
  const auto = provision === 'auto'
  if (checking && auto) throw Error('A validação exige aprovação manual.')
  if (auto && !pool.size && !apiKey) throw Error('Provisionamento automático exige MULTI_POOL ou VERTRA_API_KEY no portal.')
  if (checking && apiKey) throw Error('Não use chave da Vertra durante a validação.')
  // Fix the source before removing previously assigned workers. An exhausted pool must never trigger an API purchase.
  const autoPool = auto && pool.size > 0
  return { origin, ram, slots, limit, budget, apiKey, auto, autoPool, remoteLogin, checking, pool, region: env.MULTI_REGION,
    maxUsers: integer(env.MULTI_ACCOUNT_LIMIT, 250, 1, 2000),
    duration: integer(env.MULTI_SESSION_MINUTES, 30, 2, 480) * 60_000,
    idle: integer(env.MULTI_IDLE_MINUTES, 10, 1, 60) * 60_000 }
}
export async function portal({ origin, env, dir = resolve('data/portal'), create }) {
  const config = configure(origin, env)
  if (env.MULTI_WORKER_KEY || ['tenant','workspace','dsh','login.txt'].some(p => existsSync(resolve(dir,'..',p))))
    throw Error('Use uma instalação exclusiva para o portal, sem dados de agentes.')
  if (config.apiKey && !create && !existsSync(new URL('../vertra.patch.yml', import.meta.url)) &&
    !existsSync(new URL('worker-' + config.ram + '.bin', import.meta.url)))
    throw Error('Gere o ZIP do portal com o valor de MULTI_WORKER_MB desta instalação.')
  const db = await accounts(dir, env)
  const allocation = provider(db, config, create)
  const gate = broker(db, config)
  const rate = limiter()
  const poll = setInterval(() => { gate.sweep(); allocation.schedule() }, 5000)
  poll.unref()
  function state(me) {
    gate.sweep()
    const result = { registration: db.regs(), checking: config.checking, automatic: config.auto }
    if (!me) return result
    result.me = { id: me.id, email: me.email, role: me.role }
    result.runtime = { ...gate.state(me.id), minutes: config.duration / 60000, remoteLogin: config.remoteLogin }
    if (result.runtime.state === 'requested' && config.autoPool && config.pool.size && allocation.capacity())
      result.runtime.waitingForWorker = true
    if (me.role === 'admin') {
      const people = db.all(`SELECT u.id,u.email,u.created,u.last_login,u.disabled,u.requested,
        w.origin,w.rss,w.error,w.id workerId,w.app FROM users u LEFT JOIN workers w ON w.uid=u.id
        WHERE u.role='member' ORDER BY u.requested IS NULL,u.requested,u.created DESC`)
      result.admin = {
        standby: allocation.standby(),
        people: people.map(u => ({ ...u, ...gate.state(u.id) })),
        stats: { total: people.length, running: gate.count(), waiting: gate.waiting(),
          slots: config.slots, limit: config.limit, free: allocation.capacity(), unallocated: allocation.unallocated(), budget: config.budget, ram: config.ram,
          portalRSS: Math.round(process.memoryUsage.rss() / 1048576), canCreate: !!config.apiKey,
          mode: config.autoPool ? 'pool' : config.auto ? 'auto' : config.apiKey ? 'api' : 'manual' },
        events: db.all(`SELECT e.at, e.action, coalesce(a.email,e.actor) actor, u.email AS target
          FROM events e LEFT JOIN users a ON a.id=e.actor LEFT JOIN users u ON u.id=e.target
          ORDER BY seq DESC LIMIT 25`),
      }
    }
    return result
  }
  function adminAction(me, input) {
    if (me.role !== 'admin') fail(403)
    const { action, uid } = input
    if (action === 'registration' && typeof input.enabled === 'boolean') {
      db.run('UPDATE settings SET signup=?', input.enabled ? 1 : 0)
      db.audit(me.id, input.enabled ? 'registration.open' : 'registration.closed')
      return {}
    }
    const user = typeof uid === 'string' && db.user(uid)
    if (!user || user.role !== 'member') fail(404, 'Conta indisponível.')
    switch (action) {
      case 'approve':
        allocation.approve(uid)
        break
      case 'suspend':
      case 'restore':
        db.run('UPDATE users SET disabled=?,requested=NULL WHERE id=?', action === 'suspend' ? 1 : 0, uid)
        db.revoke(uid)
        gate.stop(uid, me.id)
        break
      case 'stop': gate.stop(uid, me.id); break
      case 'revoke':
        db.revoke(uid)
        gate.stop(uid, me.id)
        break
      case 'create':
        allocation.provision(uid, me.id)
        break
      case 'bind':
        return { setup: allocation.manual(uid, input.origin, me.id) }
      case 'rotate': {
        const setup = allocation.rotate(uid, me.id)
        gate.stop(uid, me.id)
        return { setup }
      }
      case 'retire':
        allocation.retire(uid, input.origin)
        gate.stop(uid, me.id)
        break
      case 'retry': {
        // Only a definitive API refusal can be released. A stale or dormant worker stays pinned.
        const removed = db.run("DELETE FROM workers WHERE uid=? AND state='refused' AND seen IS NULL AND app IS NULL", uid)
        if (!removed.changes) fail(409, 'Revise a instalação na Vertra antes de prosseguir.')
        db.run('UPDATE users SET requested=NULL WHERE id=?', uid)
        break
      }
      case 'reconcile': {
        const w = db.worker(uid)
        if (w?.state !== 'review' || w.origin || !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vertraweb\.app$/.test(input.origin) ||
          input.origin === origin || allocation.reserved(input.origin)) fail(400, 'Verifique o domínio.')
        db.run("UPDATE workers SET origin=?,state='connecting',error=NULL WHERE uid=?", input.origin, uid)
        break
      }
      default: fail(400)
    }
    db.audit(me.id, 'admin.' + action, uid)
    return {}
  }
  const server = serverFor(async (req, res) => {
    checkHost(req, origin)
    if (req.url === '/internal/worker') {
      if (req.headers.origin || req.headers.cookie) fail(403)
      const key = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1]
      if (!key) fail(403)
      const input = await body(req)
      const reply = gate.verifyWorker(key, input)
      if (input.action === 'standby') allocation.schedule()
      return json(res, reply)
    }
    const asset = assets.get(req.url)
    if (req.method === 'GET' && asset) {
      if (req.url !== '/' && req.headers['sec-fetch-site'] === 'cross-site') fail(403)
      res.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; " +
        "script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'")
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      res.writeHead(200, { 'Content-Type': asset[1] }).end(asset[0])
      return
    }
    secure(req, origin)
    if (req.method === 'GET' && req.url === '/api/state') {
      return json(res, state(db.session(cookie(req, sid))))
    }
    if (req.url === '/_enter') {
      const ticket = (await body(req, true)).get('ticket')
      const me = db.session(cookie(req, sid))
      if (!me || !isSecret(ticket) || !gate.state(me.id).active) fail(403)
      const target = db.worker(me.id)?.origin
      if (!target) fail(403)
      const nonce = secret()
      res.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; " +
        "script-src 'nonce-" + nonce + "'; form-action " + target)
      return html(res, `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Abrindo o ambiente</title>
        <form action="${target}/_space/join" method="post">
        <input type="hidden" name="ticket" value="${ticket}"><button>Abrir ambiente</button></form>
        <script nonce="${nonce}">document.forms[0].submit()</script></html>`)
    }
    const data = await body(req)
    const { url } = req
    if (url === '/api/login' || url === '/api/register') {
      const register = url === '/api/register'
      if (register && config.checking && !normalize(data.email).endsWith('@example.invalid'))
        fail(403, 'Validação em andamento. Aguarde a abertura do cadastro público.')
      rate('auth', 120, 60_000)
      rate('address:' + digest(normalize(data.email)), 10, 300_000)
      if (register) rate('signup', 12, 60_000)
      const token = await db.authenticate(data, register, config.maxUsers)
      const previous = db.session(cookie(req, sid))
      if (previous) {
        db.run('DELETE FROM sessions WHERE hash=?', previous.hash)
        gate.sweep()
      }
      issue(res, sid, token, ttl)
      return json(res, { ok: true })
    }
    const me = db.session(cookie(req, sid))
    if (!me) fail(401, 'Entre novamente para continuar.')
    rate('api:' + me.id, 90, 60_000)
    if (url === '/api/logout') {
      db.run('DELETE FROM sessions WHERE hash=?', me.hash)
      gate.sweep()
      issue(res, sid, '', 0)
      res.setHeader('Clear-Site-Data', '"cache", "storage"')
      return json(res, { ok: true })
    }
    if (url === '/api/password') {
      rate('change:' + me.id, 6, 300_000)
      const token = await db.changePassword(me, data)
      gate.stop(me.id, me.id)
      issue(res, sid, token, ttl)
      return json(res, { ok: true })
    }
    if (url === '/api/admin') return json(res, adminAction(me, data))
    if (me.role !== 'member') fail(403)
    if (url === '/api/stop') {
      gate.stop(me.id, me.id)
      db.run('UPDATE users SET requested=NULL WHERE id=?', me.id)
      return json(res, { ok: true })
    }
    if (url === '/api/open') {
      if (!db.worker(me.id)) {
        // Preserve request order even when two clicks reach the portal in the same millisecond.
        db.run(`UPDATE users SET requested=max(?,coalesce((SELECT max(requested)+1 FROM users),0))
          WHERE id=? AND requested IS NULL`, Date.now(), me.id)
        allocation.schedule()
      }
      return json(res, gate.open(me))
    }
    fail(404)
  })
  server.on('upgrade', (_,socket) => socket.destroy())
  return { server, async close() {
    clearInterval(poll)
    await closeServer(server)
    await allocation.drain()
    await db.close()
  } }
}
