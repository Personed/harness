import { readFileSync } from 'node:fs'
import { limiter, normalize, sid, ttl } from './store.js'
import { body, cookie, digest, fail, issue, json } from './common.js'

const assets = new Map([['/', 'index.html', 'text/html'], ['/portal.js', 'portal.js', 'text/javascript'],
  ['/portal.css', 'portal.css', 'text/css']].map(([route, path, type]) =>
  [route, [readFileSync(new URL('public/' + path, import.meta.url)), type + '; charset=utf-8']]))

export function servePortal(req, res) {
  const asset = assets.get(req.url)
  if (req.method === 'GET' && asset) {
    if (req.url !== '/' && req.headers['sec-fetch-site'] === 'cross-site') fail(403)
    res.setHeader('Content-Security-Policy', "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; " +
      "script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; form-action 'self'")
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.writeHead(200, { 'Content-Type': asset[1] }).end(asset[0])
    return true
  }
}

export function access(db, config, gate, adminAction) {
  const rate = limiter()
  return async (req, res) => {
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
      if (config.mode) res.setHeader('Clear-Site-Data', '"cache", "storage"')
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
      if (config.mode) res.setHeader('Clear-Site-Data', '"cache", "storage"')
      issue(res, sid, token, ttl)
      return json(res, { ok: true })
    }
    if (url === '/api/admin') return json(res, adminAction(me, data))
    return me
  }
}
