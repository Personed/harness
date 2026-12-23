import { createHash, randomBytes } from 'node:crypto'
import { isIP } from 'node:net'
import { createServer } from 'node:http'

export const secret = () => randomBytes(32).toString('base64url')
export const digest = value => createHash('sha256').update(value).digest('hex')
export const isSecret = value => typeof value === 'string' && /^[\w-]{43}$/.test(value)
export function parseOrigin(value) {
  const url = URL.parse(value || '')
  if (!url || url.protocol !== 'https:' || url.port || isIP(url.hostname) ||
    !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(url.hostname) ||
    ![url.origin, url.origin + '/'].includes(value)) throw Error('Informe a origem HTTPS sem caminho ou porta')
  return url.origin
}
export function integer(value, fallback, min, max) {
  if (value === undefined) return fallback
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) throw Error('Invalid resource limit')
  return Number(value)
}
export function fail(code, message = 'Acesso negado.') {
  throw Object.assign(new Error(message), { status: code })
}
export function cookie(req, name) {
  const parts = (req.headers.cookie || '').split(';').map(v => v.trim()).filter(v => v.startsWith(name + '='))
  if (parts.length !== 1) return
  const value = parts[0].slice(name.length + 1)
  return isSecret(value) ? value : undefined
}
export function issue(res, name, value, seconds) {
  res.setHeader('Set-Cookie', name + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=' + seconds)
}
export function checkHost(req, origin, ws = false) {
  const scheme = req.headers['x-forwarded-proto']
  if (!origin || 'https://' + req.headers.host !== origin ||
    (scheme && scheme !== 'https' && !(ws && scheme === 'wss')) ||
    !req.url.startsWith('/') || req.url.startsWith('//') || req.url.includes('\\')) fail(403)
}
export function secure(req, origin) {
  checkHost(req, origin)
  if ((req.headers.origin && req.headers.origin !== origin) ||
      (req.method !== 'GET' && req.headers.origin !== origin)) fail(403)
  if (req.headers['sec-fetch-site'] && !['none', 'same-origin'].includes(req.headers['sec-fetch-site'])) fail(403)
}
export async function body(req, form = false, maxBytes = 8192) {
  if (req.method !== 'POST') fail(405)
  const type = req.headers['content-type']?.split(';')[0].trim()
  if (type !== (form ? 'application/x-www-form-urlencoded' : 'application/json')) fail(415)
  const buffer = []
  let length = 0
  for await (const part of req) {
    if ((length += part.length) > maxBytes) fail(413, 'Pedido grande demais.')
    buffer.push(part)
  }
  const value = Buffer.concat(buffer).toString('utf8')
  if (form) return new URLSearchParams(value)
  try {
    const fields = JSON.parse(value)
    if (fields && typeof fields === 'object' && !Array.isArray(fields)) return fields
  } catch {}
  fail(400, 'Pedido inválido.')
}
export function json(res, value, code = 200) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value))
}
export function html(res, value, code = 200) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8' }).end(value)
}
export function serverFor(handler) {
  const server = createServer({ maxHeaderSize: 16384, requestTimeout: 20000, headersTimeout: 10000 }, (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Strict-Transport-Security', 'max-age=31536000')
    if (req.url === '/healthz' && ['GET', 'HEAD'].includes(req.method)) return res.end('ok\n')
    handler(req, res).catch(err => {
      if (res.headersSent || res.destroyed) return res.destroy()
      if (!err.status) console.error('Internal service error', err.code || err.name)
      json(res, { error: err.status ? err.message : 'Serviço temporariamente indisponível.' }, err.status || 500)
    })
  })
  server.maxConnections = 192
  return server
}
export function closeServer(server) {
  return new Promise(resolve => {
    server.close(resolve)
    server.closeAllConnections()
  })
}
