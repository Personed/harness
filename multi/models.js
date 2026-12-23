import { pipeline } from 'node:stream/promises'
import { modelRoutes } from './browser/routes.js'
import { fail } from './common.js'

// No user-selected host, redirects, shared keys, cookies or upstream Set-Cookie.
// The original DSH adapter owns the request and consumes the streamed response.
export async function relay(req, res, transport = fetch) {
  const url = modelRoutes.get(req.url)
  if (!url) fail(404)
  const method = req.url === '/api/model/deepseek-list' ? 'GET' : 'POST'
  if (method !== req.method) fail(405)
  const headers = new Headers()
  for (const key of ['authorization', 'x-api-key', 'anthropic-version', 'anthropic-beta', 'accept',
    'x-deepseek-harness-user-id', 'x-deepseek-harness-session-id', 'x-deepseek-harness-compact']) {
    if (req.headers[key]) headers.set(key, req.headers[key])
  }
  if (!headers.has('authorization') && !headers.has('x-api-key')) fail(400, 'Configure a chave do provedor.')
  if (method === 'POST') {
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415)
    headers.set('content-type', 'application/json')
  }
  const cancel = new AbortController()
  res.on('close', () => cancel.abort())
  try {
    const result = await transport(url, { method, headers, redirect: 'error',
      signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(600000)]),
      ...(method === 'POST' ? { body: req, duplex: 'half' } : {}) })
    const type = result.headers.get('content-type')?.split(';')[0]
    res.writeHead(result.status, {
      'Content-Type': type === 'text/event-stream' ? type : 'application/json',
      'X-Accel-Buffering': 'no',
    })
    if (!result.body) return res.end()
    await pipeline(result.body, res)
  } catch {
    if (!res.headersSent) fail(502, 'Falha na conexão com o provedor do modelo.')
    res.destroy()
  }
}
