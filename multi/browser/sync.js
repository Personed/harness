import { modelRoutes } from './routes.js'

function installModelTransport() {
  const network = self.fetch.bind(self)
  const routes = new Map([...modelRoutes].map(([route, url]) => [url, route]))
  self.fetch = async (input, init) => {
    const route = routes.get(input instanceof Request ? input.url : String(input))
    if (!route) return network(input, init)
    const request = new Request(input, init)
    const headers = new Headers(request.headers)
    headers.set('X-Harness-Session', self.name)
    return network(route, { method: request.method, headers, signal: request.signal, redirect: 'error',
      body: request.body ? await request.blob() : undefined })
  }
}

// Only the two writable directories of the official overlay format persist.
// Never replay changes to the packaged modules or boot configuration.
function persistent(path) {
  return /^(home|workspace)\//.test(path) && path !== 'home/cordis.patch.yml' &&
    !path.includes('\\') && !path.includes('\0') && !path.split('/').some(p => !p || p === '.' || p === '..') &&
    !(path.startsWith('home/') && /\.(tmp|lock)$/.test(path))
}
const tell = storage => self.postMessage({ storage })
const stream = (blob, transform) => new Response(blob.stream().pipeThrough(transform))

export async function restore(vfs, root) {
  installModelTransport()
  const headers = { 'X-Harness-Session': self.name }
  const response = await fetch('/api/workspace', { headers, cache: 'no-store' })
  if (response.status === 401) tell('expired')
  if (!response.ok) throw Error('Workspace unavailable')
  let version = Number(response.headers.get('X-Harness-Version'))
  const files = new Map()
  if (version) {
    const data = await stream(await response.blob(), new DecompressionStream('gzip')).json()
    for (const [path, entry] of data) {
      if (!persistent(path)) throw Error('Invalid workspace entry')
      const options = { mode: entry.mode, mtimeMs: entry.mtimeMs }
      if (entry.data === null) vfs.seedDirectory(root + '/' + path, options)
      else vfs.seed(root + '/' + path, Uint8Array.fromBase64(entry.data), options)
      files.set(path, entry)
    }
  }
  let pending = false, saving = false, stopped = false, timer
  async function flush() {
    if (!pending || saving || stopped) return
    pending = false
    saving = true
    let delay = 250
    try {
      const blob = new Blob([JSON.stringify([...files])])
      const image = await stream(blob, new CompressionStream('gzip')).blob()
      const result = await fetch('/api/workspace', { method: 'POST', body: image, keepalive: image.size < 60000,
        headers: { ...headers, 'Content-Type': 'application/octet-stream', 'X-Harness-Version': String(version) } })
      if (result.status === 401 || result.status === 409) {
        stopped = true
        return tell(result.status === 401 ? 'expired' : 'conflict')
      }
      if (result.status === 413) return tell('large')
      if (!result.ok) throw Error('Save failed')
      version = (await result.json()).version
      if (!pending) tell('saved')
    } catch {
      pending = true
      delay = 3500
      tell('retry')
    } finally {
      saving = false
      if (pending && !stopped) timer = setTimeout(flush, delay)
    }
  }
  vfs.subscribe(event => {
    if (stopped || !event.path.startsWith(root + '/')) return
    const path = event.path.slice(root.length + 1)
    if (!persistent(path)) return
    if (event.kind === 'remove') {
      let removed = false
      for (const key of files.keys()) {
        if (key === path || key.startsWith(path + '/')) { files.delete(key); removed = true }
      }
      if (!removed) return
    } else {
      const prev = files.get(path)
      const data = event.kind === 'chmod' ? prev?.data : event.kind === 'mkdir' ? null : event.bytes.toBase64()
      if (data === undefined || (prev?.data === data && prev?.mode === event.mode)) return
      files.set(path, { data, mode: event.mode, mtimeMs: Date.now() })
    }
    if (!pending) tell('dirty')
    pending = true
    if (!saving) {
      clearTimeout(timer)
      timer = setTimeout(flush, 200)
    }
  })
}
