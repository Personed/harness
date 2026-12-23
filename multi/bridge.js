import { createProxyServer } from 'httpxy'
import { fail, html } from './common.js'
import { launch } from './native.js'

function connect(entry, config, onExit) {
  const engine = launch(entry, config, onExit)
  const ready = engine.ready.then(({ port, key, cookie }) => {
    const proxy = createProxyServer({
      target: new URL('http://127.0.0.1:' + port), xfwd: false, maxRedirects: 0,
      changeOrigin: false, upgradeTimeout: 12000, headers: { 'x-harness-private': key },
    })
    proxy.on('proxyRes', upstream => {
      const h = upstream.headers
      const viewer = h['set-cookie']?.find(c => c.startsWith('__Secure-vertra-viewer='))
      delete h['set-cookie']
      if (config.remoteLogin && viewer)
        h['set-cookie'] = [viewer.replace('; Path=/', '; Path=' + entry.path)]
      for (const name of Object.keys(h)) {
        if (name.startsWith('access-control-') || ['clear-site-data','service-worker-allowed','alt-svc'].includes(name))
          delete h[name]
      }
      h['cache-control'] = 'private, no-store'
      h['referrer-policy'] = 'no-referrer'
      h['x-frame-options'] = 'DENY'
    })
    return { proxy, cookie }
  })
  return { ready, stop: engine.stop }
}

export async function forward(req, res, head, entry, config, gate, me) {
  const path = req.url.slice(entry.path.length - 1)
  const url = new URL(path, config.origin)
  if (path.startsWith('//') || url.origin !== config.origin || url.searchParams.has('token') ||
      url.searchParams.has('login') || url.pathname.startsWith('/pairing/') ||
      req.headers['service-worker'] || req.headers['sec-fetch-dest'] === 'serviceworker') fail(403)
  if (url.pathname.startsWith('/_vertra/') && !config.remoteLogin) {
    if (head || req.method !== 'GET') fail(403)
    return html(res, '<html lang="pt-BR"><meta charset="utf-8"><p>O navegador temporário está desativado. Configure uma chave de API em Modelos.</p><a href="../">Voltar ao Harness</a>', 403)
  }
  if (!entry.engine) entry.engine = connect(entry, config, () => gate.stop(entry.uid))
  const { proxy, cookie } = await entry.engine.ready.catch(() => {
    gate.stop(entry.uid)
    fail(503, 'Não foi possível iniciar o ambiente isolado. Volte ao portal e tente de novo.')
  })
  gate.requireLease(me, req.url)
  req.url = path
  const viewer = config.remoteLogin && req.headers.cookie?.split(';').map(v => v.trim())
    .find(v => /^__Secure-vertra-viewer=[\w-]{43}$/.test(v))
  // DSH only receives its own cookie. Strip client-supplied proxy and auth headers.
  req.headers.cookie = cookie + (viewer ? '; ' + viewer : '')
  for (const name of Object.keys(req.headers))
    if (/^(authorization$|proxy-|forwarded$|x-forwarded-|x-harness-)/.test(name)) delete req.headers[name]
  if (head) {
    entry.sockets.add(res)
    res.once('close', () => {
      entry.sockets.delete(res)
      entry.last = Date.now()
    })
    return proxy.ws(req, res, {}, head)
  }
  return proxy.web(req, res)
}
