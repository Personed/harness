/** HTTPS terminates at Vertra. Only DSH on the local interface handles credentials. */
import { createServer, get } from 'node:http'
import { isIP } from 'node:net'
import { createProxyServer } from 'httpxy'

export const backend = new URL('http://127.0.0.1:3080')

/**
 * Take the public authority from deployment settings only.
 * @param {NodeJS.ProcessEnv} env Runtime settings injected by the platform.
 * @returns {{origin: string, host: string, port: number}} Validated listener settings.
 */
export function settings(env) {
  const value = env.DSH_PUBLIC_URL?.trim()
  const url = value && URL.parse(value)
  if (!url || url.protocol !== 'https:' || url.port || isIP(url.hostname)
    || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/u.test(url.hostname)
    || (value !== url.origin && value !== url.href) || url.href !== url.origin + '/') {
    throw new Error('Set DSH_PUBLIC_URL to the exact HTTPS origin, e.g. https://harness.example.com')
  }
  const port = env.PORT ?? '80'
  if (!/^[1-9]\d{0,4}$/u.test(port) || Number(port) > 65535 || port === backend.port) {
    throw new Error('PORT must be a valid TCP port distinct from the DSH listener')
  }
  return { origin: url.origin, host: url.host, port: Number(port) }
}

function allowed(req, config) {
  const { host, origin, 'x-forwarded-proto': scheme } = req.headers
  return host?.toLowerCase() === config.host
    && (origin === undefined || origin === config.origin)
    && (scheme === undefined || scheme === 'https')
    && req.url.startsWith('/') && !req.url.startsWith('//')
}

function checkBackend(host, res) {
  // Vertra may probe by IP. Do not pass its headers, credentials or path to DSH.
  const probe = get(backend, {
    headers: { host }, signal: AbortSignal.timeout(3000), agent: false,
  }, response => {
    response.resume()
    const ok = response.statusCode === 200 || response.statusCode === 401
    res.writeHead(ok ? 200 : 503).end(ok ? 'ok\n' : 'unavailable\n')
  })
  probe.once('error', () => {
    if (!res.headersSent) res.writeHead(503).end('unavailable\n')
  })
}

/**
 * Forward a single public origin to DSH, preserving its Host, Origin and signed cookies.
 * @param {ReturnType<typeof settings>} config Listener settings.
 * @returns {import('node:http').Server} An unbound HTTP server including the WebSocket handler.
 */
export function createGateway(config) {
  const proxy = createProxyServer({
    target: backend, changeOrigin: false, xfwd: false, upgradeTimeout: 10_000,
  })
  proxy.on('proxyRes', upstream => {
    const headers = upstream.headers
    const cookies = headers['set-cookie']
    if (cookies) {
      headers['set-cookie'] = cookies.map(cookie =>
        /;\s*secure(?:;|$)/iu.test(cookie) ? cookie : cookie + '; Secure')
      headers['cache-control'] = 'private, no-store'
    }
    headers['referrer-policy'] = 'no-referrer'
    headers['strict-transport-security'] = 'max-age=31536000'
  })

  const server = createServer((req, res) => {
    if (req.url === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
      res.setHeader('Cache-Control', 'no-store')
      checkBackend(config.host, res)
      return
    }
    if (!allowed(req, config)) return res.writeHead(403).end()
    proxy.web(req, res).catch(() => {
      if (res.headersSent) res.destroy()
      else res.writeHead(502).end('Harness unavailable\n')
    })
  })
  server.on('upgrade', (req, socket, head) => {
    if (!allowed(req, config)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    proxy.ws(req, socket, {}, head).catch(() => socket.destroy())
  })
  return server
}
