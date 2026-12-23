import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { accounts, sid } from './store.js'
import { checkHost, closeServer, cookie, fail, html, integer, json, secure, serverFor } from './common.js'
import { access, servePortal } from './access.js'
import { leases } from './leases.js'
import { supported } from './native.js'
import { prepareNative } from './install.js'
import { workspace } from './workspace.js'

export function configure(origin, env) {
  const budget = integer(env.MULTI_BUDGET_MB, 1536, 1024, 102400)
  const slots = Math.min(2, Math.floor((budget - 512) / 512))
  const mode = env.MULTI_ENGINE || 'auto'
  if (!['auto','web','native'].includes(mode)) throw Error('Use MULTI_ENGINE=auto, web ou native.')
  // Old pool, provisioning and provider settings have no effect, including during an upgrade.
  return { origin, mode, budget, limit: integer(env.MULTI_CONCURRENCY, slots, 1, slots),
    maxUsers: integer(env.MULTI_ACCOUNT_LIMIT, 250, 1, 2000),
    duration: integer(env.MULTI_SESSION_MINUTES, 30, 2, 480) * 60_000,
    idle: integer(env.MULTI_IDLE_MINUTES, 10, 1, 60) * 60_000,
    remoteLogin: env.MULTI_REMOTE_LOGIN === 'true' }
}

export async function single({ origin, env, dir = resolve('data'), send, now, probe = supported }) {
  const config = configure(origin, env)
  if (env.MULTI_WORKER_KEY || ['tenant','workspace','dsh','login.txt'].some(p => existsSync(join(dir,p))))
    throw Error('Use o volume do portal ou um volume novo. Preserve os arquivos do ambiente antigo para migração.')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  config.members = join(realpathSync(dir), 'members')
  if (existsSync(config.members) && realpathSync(config.members) !== config.members)
    throw Error('Diretório de membros inválido.')
  const db = await accounts(join(dir, 'portal'), env)
  const gate = leases(db, config, now)
  const authorize = access(db, config, gate, adminAction)
  const web = workspace(db, send)
  const poll = setInterval(gate.sweep, 5000)
  poll.unref()
  let forward, engine = 'preparing'
  // The portal and its health check stay available even if the optional runtime
  // cannot be installed on this host. Never run a shell outside a sandbox.
  async function prepare() {
    if (config.mode !== 'web' && probe(join(realpathSync(dir), 'portal', 'portal.sqlite'))) {
      try {
        await prepareNative()
        forward = (await import('./bridge.js')).forward
        engine = 'native'
        return
      } catch {
        console.warn('Não foi possível preparar as dependências do Harness completo.')
      }
    }
    engine = config.mode === 'native' ? 'unavailable' : 'web'
  }
  const ready = prepare()

  function state(me) {
    gate.sweep()
    const result = { registration: db.regs(), automatic: true, single: true, engine }
    if (!me) return result
    result.me = { id: me.id, email: me.email, role: me.role }
    result.runtime = { ...gate.state(me.id), minutes: config.duration / 60000,
      remoteLogin: engine === 'native' && config.remoteLogin }
    if (me.role === 'admin') {
      const people = db.all("SELECT id,email,created,last_login,disabled FROM users WHERE role='member' ORDER BY created DESC")
      result.admin = {
        standby: [], people: people.map(u => ({ ...u, ...gate.state(u.id) })),
        stats: { total: people.length, running: gate.count(), waiting: gate.waiting(), slots: config.limit,
          limit: config.limit, free: config.limit - gate.count(), budget: config.budget,
          portalRSS: Math.round(process.memoryUsage.rss() / 1048576), mode: 'single' },
        events: db.all(`SELECT e.at, e.action, coalesce(a.email,e.actor) actor, u.email AS target
          FROM events e LEFT JOIN users a ON a.id=e.actor LEFT JOIN users u ON u.id=e.target
          ORDER BY seq DESC LIMIT 25`),
      }
    }
    return result
  }
  function adminAction(me, { action, uid, enabled }) {
    if (me.role !== 'admin') fail(403)
    if (action === 'registration' && typeof enabled === 'boolean') {
      db.run('UPDATE settings SET signup=?', enabled ? 1 : 0)
      db.audit(me.id, enabled ? 'registration.open' : 'registration.closed')
      return {}
    }
    if (typeof uid !== 'string' || db.user(uid)?.role !== 'member') fail(404, 'Conta indisponível.')
    if (!['suspend','restore','revoke','stop'].includes(action)) fail(400, 'Ação indisponível.')
    if (action === 'suspend' || action === 'restore')
      db.run('UPDATE users SET disabled=?,requested=NULL WHERE id=?', action === 'suspend' ? 1 : 0, uid)
    if (action !== 'stop') db.revoke(uid)
    gate.stop(uid, me.id)
    db.audit(me.id, 'admin.' + action, uid)
    return {}
  }
  const server = serverFor(async (req, res) => {
    checkHost(req, origin)
    if (servePortal(req, res)) return
    secure(req, origin)
    if (req.method === 'GET' && req.url === '/api/state') return json(res, state(db.session(cookie(req, sid))))
    if (req.url.startsWith('/_app/')) {
      const me = db.session(cookie(req, sid))
      let entry
      try { entry = gate.requireLease(me, req.url) } catch (err) {
        if (err.status === 403 && req.headers['sec-fetch-dest'] === 'document')
          return html(res, '<html lang="pt-BR"><meta charset="utf-8"><p>Sessão encerrada.</p><a href="/">Voltar ao portal</a>', 403)
        throw err
      }
      if (forward) return forward(req, res, null, entry, config, gate, me)
      return web(req, res, entry, () => gate.requireLease(me, req.url))
    }
    if (!req.url.startsWith('/api/')) fail(404)
    const me = await authorize(req, res)
    if (!me) return
    if (req.url === '/api/stop') {
      await gate.stop(me.id)
      return json(res, { ok: true })
    }
    if (req.url === '/api/open') {
      if (engine === 'preparing') fail(503, 'Preparando o Harness. Aguarde um instante.')
      if (engine === 'unavailable') fail(503, 'Isolamento indisponível. A administração pode ativar o modo web.')
      return json(res, gate.open(me))
    }
    fail(404)
  })
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    void (async () => {
      checkHost(req, origin, true)
      if (!forward || req.method !== 'GET' || req.headers.origin !== origin ||
          req.headers.upgrade?.toLowerCase() !== 'websocket' ||
          (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) fail(403)
      const me = db.session(cookie(req, sid))
      const entry = gate.requireLease(me, req.url)
      await forward(req, socket, head, entry, config, gate, me)
    })().catch(() => {
      if (!socket.destroyed) socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
    })
  })
  return { server, ready, get engine() { return engine }, async close() {
    clearInterval(poll)
    await Promise.all([closeServer(server), gate.close()])
    await db.close()
  } }
}
