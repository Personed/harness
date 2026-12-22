/** The signed-in owner can open a private, single-use viewer. No anonymous routes. */
import { randomBytes, createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { WebSocketServer } from 'ws'
import { limitMs, platform, route } from './paths.js'
import { runSession } from './session.js'
import { launchViewer } from './viewer.js'

export const inject = ['webServer', 'deepseekAccount']
const html = readFileSync(new URL('viewer.html', import.meta.url), 'utf8')
const client = readFileSync(new URL('client.js', import.meta.url), 'utf8')
const statusText = { 400: 'Bad Request', 403: 'Forbidden', 409: 'Conflict' }

function reject(socket, code) {
  socket.end('HTTP/1.1 ' + code + ' ' + statusText[code] +
    '\r\nCache-Control: no-store\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
}

function binding(req, peer, origin) {
  const h = req.headers
  if (peer?.principal.kind !== 'owner' || peer.signal.aborted || !h.cookie ||
      'https://' + h.host !== origin || (h.origin && h.origin !== origin) ||
      (h['sec-fetch-site'] && !['none','same-origin'].includes(h['sec-fetch-site']))) return
  return createHash('sha256').update(h.cookie).digest('hex')
}

export function install(ctx, { origin, issuer, launch, timeout = limitMs }) {
  const { webServer: web, deepseekAccount: account } = ctx
  const tickets = new Map()
  const wss = new WebSocketServer({
    noServer: true, perMessageDeflate: false, maxPayload: 2048, handleProtocols: () => 'vertra.v1',
  })
  let active
  const releasePage = web.register({
    kind: 'exact', path: route, auth: 'required',
    handler(req, res, peer) {
      res.setHeader('Cache-Control', 'private, no-store')
      res.setHeader('X-Frame-Options', 'DENY')
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'no-referrer')
      const owner = binding(req, peer, origin)
      if (!owner || req.url !== route || req.method !== 'GET') return res.writeHead(403).end()
      const nonce = randomBytes(24).toString('base64url')
      const ticket = randomBytes(32).toString('base64url')
      while (tickets.size >= 12) tickets.delete(tickets.keys().next().value)
      tickets.set(ticket, { owner, until: Date.now() + 120_000 })
      res.setHeader('Content-Security-Policy', [
        "default-src 'none'", "frame-ancestors 'none'", "form-action 'none'", "base-uri 'none'",
        "script-src 'nonce-" + nonce + "'", "style-src 'nonce-" + nonce + "'",
        "img-src blob:", "connect-src wss://" + req.headers.host,
      ].join('; '))
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(html.replaceAll('%NONCE%', nonce).replace('%TICKET%', ticket).replace('%SCRIPT%', () => client))
    },
  })

  const releaseStream = web.registerUpgrade({
    path: route + '/session', auth: 'required',
    handler(req, socket, head, peer) {
      const owner = binding(req, peer, origin)
      if (!owner || req.headers.origin !== origin || req.url !== route + '/session') return reject(socket, 403)
      // Send a one-use ticket in the opening handshake, never in a URL or access log.
      const match = /^vertra\.v1,\s*([a-zA-Z0-9_-]{43})$/.exec(req.headers['sec-websocket-protocol'] ?? '')
      const ticket = match && tickets.get(match[1])
      if (!ticket || ticket.owner !== owner || ticket.until < Date.now()) return reject(socket, 403)
      tickets.delete(match[1])
      if (active) return reject(socket, 409)
      wss.handleUpgrade(req, socket, head, ws => {
        const controller = new AbortController()
        const signal = AbortSignal.any([controller.signal, peer.signal])
        const done = runSession({
          account, issuer, launch, ws, signal, timeout, loopback: web.getOrigin(),
        }).catch(() => ws.terminate()).finally(() => { active = undefined })
        active = { controller, done }
      })
    },
  })

  ctx.on('dispose', async () => {
    releasePage()
    releaseStream()
    tickets.clear()
    active?.controller.abort()
    await active?.done
    for (const ws of wss.clients) ws.terminate()
    wss.close()
  })
}

export function apply(ctx) {
  const origin = new URL(process.env.DSH_PUBLIC_URL).origin
  install(ctx, { origin, issuer: platform, launch: launchViewer })
}
