import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { relay } from './models.js'
import { unzipSync } from 'fflate'
import { digest, fail, html, json } from './common.js'

const types = {
  '.js': 'text/javascript', '.css': 'text/css', '.txt': 'text/plain', '.png': 'image/png',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
  '.gz': 'application/octet-stream',
}
const read = path => readFileSync(new URL(path, import.meta.url))
// Only the build artifact is unpacked here. Browser workspaces are opaque
// blobs and are never opened, served as code or executed by this process.
const bundle = unzipSync(read('harness.bundle'))
const index = Buffer.from(bundle['index.html']).toString()
delete bundle['index.html']
for (const name of ['entry.js', 'sync.js', 'routes.js']) bundle[name] = read('browser/' + name)
const assets = new Map(Object.entries(bundle).map(([path, bytes]) =>
  ['/' + path, { bytes, etag: '"' + digest(bytes) + '"', type: types[extname(path)] }]))

// Bind each tab to the login that loaded it. A new session in another tab
// must never read or write the old tab's data under a different account.
const scope = me => digest('harness-web:' + me.hash)
export function web(req, res, me, path) {
  if (!me) fail(401)
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
  if (path === '/') {
    res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; " +
      "script-src 'self' blob: 'unsafe-eval' 'sha256-YVeBpuGsAqRBvbW9qF5RuuTNw2DCTvUAo7E2V+F7kP0=' 'sha256-H+N1ZBHPqL2ck+XUrfp3rI+VZ3D9rUJDtog4bqvEDkk='; worker-src 'self' blob:; style-src 'self' 'unsafe-inline' blob:; " +
      "img-src 'self' blob: data: https:; font-src 'self' blob: data:; connect-src 'self' blob: https:; " +
      "media-src 'self' blob: data:; frame-src 'self' blob:; object-src 'none'; form-action 'self'")
    return html(res, index.replace('<head>', '<head><meta name="harness-session" content="' + scope(me) + '">'))
  }
  if (path === '/open-in-app/apps') return json(res, [])
  const asset = assets.get(path)
  if (!asset?.type) fail(404)
  if (path === '/worker.js') {
    // The official worker loads its packaged modules with Function().
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self' 'unsafe-eval'; " +
      "connect-src 'self' blob: https:; worker-src 'self'")
  }
  res.setHeader('Cache-Control', 'private, no-cache')
  res.setHeader('ETag', asset.etag)
  if (req.headers['if-none-match'] === asset.etag) return res.writeHead(304).end()
  res.writeHead(200, { 'Content-Type': asset.type, 'Content-Length': asset.bytes.length }).end(asset.bytes)
}

const maxSize = 12 * 1024 ** 2
export function workspace(db, transport) {
  let uploads = 0
  return async (req, res, me) => {
    if (!me || req.headers['x-harness-session'] !== scope(me)) fail(401)
    if (req.url.startsWith('/api/model/')) return relay(req, res, transport)
    if (req.url === '/api/session' && req.method === 'GET') return res.writeHead(204).end()
    if (req.method === 'GET') {
      const row = db.get('SELECT version,image FROM workspaces WHERE uid=?', me.id)
      res.writeHead(200, { 'Content-Type': 'application/octet-stream',
        'X-Harness-Version': String(row?.version ?? 0) }).end(row?.image)
      return
    }
    if (req.method !== 'POST' || req.url !== '/api/workspace') fail(405)
    if (req.headers['content-type'] !== 'application/octet-stream') fail(415)
    const expected = Number(req.headers['x-harness-version'])
    if (!Number.isSafeInteger(expected) || expected < 0) fail(400)
    if (uploads >= 3) fail(429)
    uploads++
    try {
      let size = 0
      const chunks = []
      for await (const chunk of req) {
        if ((size += chunk.length) > maxSize) fail(413)
        chunks.push(chunk)
      }
      if (!size) fail(400)
      if (!db.session(me.hash, true)) fail(401)
      const image = Buffer.concat(chunks)
      const saved = expected === 0
        ? db.run('INSERT OR IGNORE INTO workspaces(uid,version,image) VALUES(?,1,?)', me.id, image)
        : db.run('UPDATE workspaces SET version=version+1,image=? WHERE uid=? AND version=?', image, me.id, expected)
      if (!saved.changes) fail(409)
      return json(res, { version: expected + 1 })
    } finally { uploads-- }
  }
}
