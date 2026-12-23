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

function allowed(req, config, upgrade = false) {
  const { host, origin, 'x-forwarded-proto': scheme } = req.headers
  return host?.toLowerCase() === config.host
    && (origin === undefined || origin === config.origin)
    && (scheme === undefined || scheme === 'https' || (upgrade && scheme === 'wss'))
    && req.url.startsWith('/') && !req.url.startsWith('//')
}

// Harness refuses requests initiated by external sites. For a bare address
// opened from a link, offer a static page with a deliberate same-site click.
// Never forward that request, expose a session, or handle a token here.
function externalEntry(req, res) {
  if (req.method !== 'GET' || req.url !== '/' || req.headers['sec-fetch-site'] !== 'cross-site'
    || req.headers['sec-fetch-mode'] !== 'navigate' || req.headers['sec-fetch-dest'] !== 'document') return false
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store',
    'Referrer-Policy': 'no-referrer', 'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  })
  res.end(`<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>DeepSeek Harness</title>
<style>:root{color-scheme:light dark;font:16px/1.55 system-ui,sans-serif}
body{margin:0;display:grid;min-height:100dvh;place-items:center}main{max-width:390px;padding:24px}
h1{font-size:24px}a{display:block;background:#3459db;color:#fff;border-radius:8px;text-align:center;
padding:12px;text-decoration:none;font-weight:600}</style>
<main><h1>DeepSeek Harness</h1><p>Você abriu um link externo. Continue nesta aba para acessar o servidor.</p>
<p>Na tela de acesso, cole o token do Harness e escolha <strong>Entrar com DeepSeek</strong>.</p>
<a href="/">Abrir o Harness</a></main></html>`)
  return true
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
    if (externalEntry(req, res)) return
    proxy.web(req, res).catch(() => {
      if (res.headersSent) res.destroy()
      else res.writeHead(502).end('Harness unavailable\n')
    })
  })
  server.on('upgrade', (req, socket, head) => {
    if (req.headers.upgrade?.toLowerCase() !== 'websocket' || !allowed(req, config, true)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n')
      return
    }
    proxy.ws(req, socket, {}, head).catch(() => socket.destroy())
  })
  return server
}
