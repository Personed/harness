import { spawn } from 'node:child_process'
import { request } from 'node:http'
import { createInterface } from 'node:readline'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { fail } from './common.js'

const codeRoot = join(import.meta.dirname, '..')
function exchange(port, host, token) {
  return new Promise((resolve, reject) => {
    // Loopback only. Neither the login URL nor the DSH cookie is sent to an end user.
    const req = request({ hostname: '127.0.0.1', port, headers: { host }, path: '/?token=' + token,
      timeout: 6000, agent: false }, res => {
      res.resume()
      const cookie = res.headers['set-cookie']?.find(s => /^dsh-auth-[\w-]{43}=/.test(s))
      if (res.statusCode !== 303 || !cookie) return reject(Error('Host exchange failed'))
      resolve(cookie.split(';')[0])
    })
    req.on('timeout', () => req.destroy(Error('Timeout')))
    req.on('error', reject)
    req.end()
  })
}
export function runtime({ dir, port = 3080, onExit }) {
  const home = join(dir, 'dsh'), workspace = join(dir, 'workspace')
  let running, stopping
  async function start(origin, ram) {
    await stopping
    if (running) return running.ready
    for (const p of [home, workspace, join(dir, 'tmp')]) mkdirSync(p, { recursive: true, mode: 0o700 })
    const host = new URL(origin).host
    const vm = ram < 768
      ? ['--max-old-space-size=192', '--max-semi-space-size=2', '--optimize-for-size']
      : ['--max-old-space-size=320']
    const child = spawn(process.execPath, [
      ...vm, join(codeRoot, 'node_modules', '.bin', 'dsh'), 'web',
      '--patch', join(codeRoot, 'vertra.patch.yml'), '--no-open', '--host', '127.0.0.1', '--port', String(port),
      '--public-url', origin, '--trusted-host', host,
    ], {
      cwd: workspace, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { HOME: dir, TMPDIR: join(dir, 'tmp'), PATH: process.env.PATH, NO_COLOR: '1',
        LANG: 'C.UTF-8', DSH_PUBLIC_URL: origin, DSH_HOME: home, UV_THREADPOOL_SIZE: '2', MALLOC_ARENA_MAX: '2' },
    })
    const prefix = 'dsh web: ' + origin + '/?token='
    child.stderr.resume()
    const exited = new Promise(resolve => {
      child.once('exit', resolve)
      child.once('error', resolve)
    })
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Host readiness timeout')), 65000)
      const input = createInterface({ input: child.stdout })
      let found = false
      input.on('line', line => {
        if (found || !line.startsWith(prefix)) return
        const token = line.slice(prefix.length)
        if (!/^[\w-]{43}$/.test(token)) return reject(Error('Invalid host greeting'))
        found = true
        clearTimeout(timer)
        exchange(port, host, token).then(resolve, reject)
      })
      exited.then(() => {
        clearTimeout(timer)
        reject(Error('Host stopped'))
        if (running?.child === child && !stopping) onExit()
      })
    })
    running = { child, ready, exited }
    try { return await ready } catch {
      await stop()
      fail(503, 'Falha na inicialização do Harness.')
    }
  }
  function stop() {
    if (!running || stopping) return stopping
    const { child, exited } = running
    const kill = signal => {
      if (child.pid) try { process.kill(-child.pid, signal) } catch {}
    }
    stopping = (async () => {
      kill('SIGTERM')
      const timer = setTimeout(() => kill('SIGKILL'), 6500)
      await exited
      clearTimeout(timer)
      kill('SIGKILL')
      running = stopping = undefined
    })()
    return stopping
  }
  return { start, stop, port }
}
