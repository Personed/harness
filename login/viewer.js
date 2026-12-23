import { fork } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Puppeteer and Chromium only live as long as the owner keeps this connection open. */
export async function launchViewer(controls, worker = new URL('./worker.js', import.meta.url)) {
  const { url, loopback, signal, end, location, frame } = controls
  signal.throwIfAborted()
  const dir = await mkdtemp(join(tmpdir(), 'vertra-view-'))
  let child, browserPid, blocked = false
  const clean = () => rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
  try {
    signal.throwIfAborted()
    child = fork(fileURLToPath(worker), [], {
      cwd: dir, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced',
      execArgv: ['--max-old-space-size=80', '--max-semi-space-size=2', '--optimize-for-size'],
      // The browser must never inherit API keys, model configuration or debugging flags.
      env: { HOME: dir, TMPDIR: dir, LANG: 'C.UTF-8', PATH: '/usr/local/bin:/usr/bin:/bin' },
    })
  } catch (error) {
    await clean()
    throw error
  }
  // With IPC already disconnected, Node may emit exit without a stdio close.
  const exited = new Promise(resolve => {
    child.once('exit', () => {
      if (!signal.aborted) end('browser')
      resolve()
    })
    child.on('error', () => {
      if (!child.pid) resolve()
      end('browser')
    })
  })
  child.on('message', msg => {
    if (msg.pid) browserPid = msg.pid
    if (signal.aborted) return
    if (msg.origin) location(msg.origin)
    if (msg.frame) frame(msg.frame)
    if (msg.error) end(msg.error)
  })
  const send = item => {
    if (!child.connected || blocked || signal.aborted) return
    blocked = !child.send(item, error => {
      blocked = false
      if (error && !signal.aborted) end('browser')
    })
  }
  send({ url, loopback })
  return {
    input: event => send({ input: event }),
    async close() {
      if (child.connected) child.disconnect()
      const kill = setTimeout(() => {
        // Puppeteer owns Chromium's separate process group on Linux.
        if (browserPid) try { process.kill(-browserPid, 'SIGKILL') } catch {}
        child.kill('SIGKILL')
      }, 4000)
      await exited
      clearTimeout(kill)
      await clean().catch(() => console.error('[vertra] Temporary browser profile cleanup failed'))
    },
  }
}
