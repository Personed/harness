/** Authenticated Web settings and lifecycle of the workspace memory worker. */
import { action, DreamError, storage } from './policy.js'
import { Engine } from './engine.js'
import { recall } from './memory.js'
import { GitHub, githubAction } from './github.js'

export const name = 'dreaming'
export const inject = [
  'webServer', 'llm', 'storageDomain', 'systemPrompt', 'workspaceRegistry',
  'agents', 'sessionQuery', 'workingDirectory',
]

const path = '/api/dreaming'

async function readBody(req, schema) {
  const parts = []
  let length = 0
  for await (const part of req) {
    length += part.length
    if (length > 16384) throw new DreamError('invalid')
    parts.push(part)
  }
  try { return schema.parse(JSON.parse(Buffer.concat(parts).toString())) }
  catch { throw new DreamError('invalid') }
}

/** No CORS, anonymous, shared-link or agent controls. Every operation requires a signed-in owner. */
export function handler(engine, endpoint = path, schema = action) {
  return async (req, res, peer) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    const h = req.headers
    if (peer?.principal.kind !== 'owner' || peer.signal.aborted || req.url !== endpoint ||
        req.method !== 'POST' || h['content-type'] !== 'application/json' ||
        h['x-harness-dreaming'] !== '1' || h['sec-fetch-site'] !== 'same-origin' ||
        !['https://' + h.host, 'http://' + h.host].includes(h.origin)) {
      return res.writeHead(403).end('{"error":"denied"}')
    }
    try {
      const body = await readBody(req, schema)
      peer.signal.throwIfAborted()
      const result = await engine.request(body, peer.signal, { publicOrigin: h.origin })
      res.end(JSON.stringify(result))
    } catch (err) {
      const error = err instanceof DreamError ? err.message : 'failed'
      const status = { stale: 409, busy: 409, missing: 404, failed: 500 }[error] ?? 400
      res.writeHead(status).end(JSON.stringify({ error }))
    }
  }
}

/**
 * GitHub redirects the browser here after OAuth consent: a top-level cross-site
 * navigation, so no Origin/sec-fetch-site checks. The signed-in owner session
 * plus the single-use state value are the gate.
 */
export function oauthCallbackHandler(github) {
  return async (req, res, peer) => {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    const url = new URL(req.url || '/', 'https://' + (req.headers.host || 'localhost'))
    if (peer?.principal.kind !== 'owner' || peer.signal.aborted || req.method !== 'GET' ||
        url.pathname !== '/api/harness-github/oauth/callback') {
      return res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Denied.')
    }
    try {
      await github.oauth.handleCallback(url, peer.signal)
      res.writeHead(303, { Location: '/' }).end()
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
        .end('GitHub connection failed. Return to the app and try again.')
    }
  }
}

export async function apply(ctx) {
  const domain = await ctx.storageDomain.open(storage)
  const table = domain.table('projects')
  const engine = new Engine(ctx, table)
  const github = new GitHub(ctx.workspaceRegistry)
  ctx.on('dispose', async () => {
    await Promise.all([engine.stop(), github.close()])
    await domain.close()
  })
  ctx.on('session/event', (session, event) => engine.touch(session, event))
  ctx.systemPrompt.context({
    name: 'dreaming', order: 650, interpolate: false,
    text: input => recall(ctx, table, input),
  })
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path, auth: 'required', handler: handler(engine),
  }), 'dreaming: owner settings')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/api/harness-github', auth: 'required',
    handler: handler(github, '/api/harness-github', githubAction),
  }), 'GitHub: owner workspace actions')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact', path: '/api/harness-github/oauth/callback', auth: 'required',
    handler: oauthCallbackHandler(github),
  }), 'GitHub: OAuth callback')
  ctx.effect(() => {
    let active = false
    const tick = () => {
      if (active) return
      active = true
      void engine.tick()
        .catch(() => console.warn('Dreaming could not complete its scheduled check'))
        .finally(() => { active = false })
    }
    const timer = setInterval(tick, 60000)
    timer.unref()
    tick()
    return () => clearInterval(timer)
  }, 'dreaming: workspace schedule')
}
