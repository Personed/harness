import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { accounts, limiter, normalize, sid, ttl } from './store.js'
import { body, checkHost, closeServer, cookie, digest, fail, integer, issue, json, secure, serverFor } from './common.js'
import { gateway, mount } from './native/gateway.js'
import { landlock } from './native/system.js'

const assets = new Map([['/', 'index.html', 'text/html'], ['/portal.js', 'portal.js', 'text/javascript'],
  ['/portal.css', 'portal.css', 'text/css']].map(([route, path, type]) =>
  [route, [readFileSync(new URL('public/' + path, import.meta.url)), type + '; charset=utf-8']]))
assets.set('/account', assets.get('/'))

export async function portal({ origin, env, isolate = landlock, dir = resolve('data/portal') }) {
  const maxUsers = integer(env.MULTI_ACCOUNT_LIMIT, 250, 1, 2000)
  const db = await accounts(dir, env)
  const native = gateway({origin,db,dir,isolate})
  const rate = limiter()
  function state(me) {
    const result = { registration: db.regs() }
    if (!me) return result
    result.me = { id: me.id, email: me.email, role: me.role }
    if (me.role === 'admin') {
      result.admin = {
        people: db.all("SELECT id,email,created,last_login,disabled FROM users WHERE role='member' ORDER BY created DESC"),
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
    if (action === 'suspend' || action === 'restore')
      db.run('UPDATE users SET disabled=? WHERE id=?', action === 'suspend' ? 1 : 0, uid)
    else if (action !== 'revoke') fail(400)
    db.revoke(uid)
    db.audit(me.id, 'admin.' + action, uid)
    return {}
  }
  const server = serverFor(async (req, res) => {
    checkHost(req, origin)
    const { url, method } = req
    const me = db.session(cookie(req, sid))
    const path = url.split('?')[0]
    if (path.startsWith('/_h/')) {
      secure(req,origin)
      if (!me && method==='GET' && /^\/_h\/[a-f0-9]{24}\/$/.test(path))
        return res.writeHead(303,{Location:'/'}).end()
      return native.forward(req,res,me)
    }
    if (!path.startsWith('/api/')) {
      if (method!=='GET') fail(404)
      if (path==='/' && me) return res.writeHead(303,{Location:mount(me.id)}).end()
      const asset=assets.get(path)
      if (!asset) fail(404)
      res.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; " +
        "script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'")
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
      res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
      return res.writeHead(200, { 'Content-Type': asset[1] }).end(asset[0])
    }
    secure(req, origin)
    if (url === '/api/state' && method === 'GET') return json(res, state(me))
    const data = await body(req)
    if (url === '/api/login' || url === '/api/register') {
      const register = url === '/api/register'
      rate('auth', 120, 60_000)
      rate('address:' + digest(normalize(data.email)), 10, 300_000)
      if (register) rate('signup', 12, 60_000)
      const token = await db.authenticate(data, register, maxUsers)
      if (me) db.run('DELETE FROM sessions WHERE hash=?', me.hash)
      res.setHeader('Clear-Site-Data', '"cache", "storage"')
      native.sweep()
      issue(res, sid, token, ttl)
      return json(res, { ok: true })
    }
    if (!me) fail(401, 'Entre novamente para continuar.')
    rate('api:' + me.id, 90, 60_000)
    if (url === '/api/logout') {
      db.run('DELETE FROM sessions WHERE hash=?', me.hash)
      native.sweep()
      issue(res, sid, '', 0)
      res.setHeader('Clear-Site-Data', '"cache", "storage"')
      return json(res, { ok: true })
    }
    if (url === '/api/password') {
      rate('change:' + me.id, 6, 300_000)
      const token = await db.changePassword(me, data)
      native.sweep()
      issue(res, sid, token, ttl)
      return json(res, { ok: true })
    }
    if (url === '/api/admin') {
      const result = adminAction(me, data)
      native.sweep()
      return json(res, result)
    }
    fail(404)
  })
  server.on('upgrade', async (req,socket,head) => {
    socket.on('error',()=>socket.destroy())
    try {
      checkHost(req,origin,true)
      if (req.headers.origin!==origin || req.headers.upgrade?.toLowerCase()!=='websocket') fail(403)
      await native.forward(req,socket,db.session(cookie(req,sid)),head)
    } catch {
      if (!socket.destroyed) socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
    }
  })
  return { server, async close() {
    await Promise.all([native.close(),closeServer(server)])
    await db.close()
  } }
}
