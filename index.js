/** Run the installed Web profile in a separate workspace and publish its HTTPS origin. */
import { spawn } from 'node:child_process'
import { mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { backend, createGateway, settings } from './proxy.js'

process.umask(0o077)
const config = settings(process.env)
const data = resolve('data')
const home = join(data, 'dsh')
const workspace = join(data, 'workspace')
const login = join(data, 'login.txt')
mkdirSync(home, { recursive: true })
mkdirSync(workspace, { recursive: true })

const server = createGateway(config)
const sockets = new Set()
server.on('connection', socket => {
  sockets.add(socket)
  socket.once('close', () => sockets.delete(socket))
})

const child = spawn(process.execPath, [
  join(import.meta.dirname, 'node_modules', '.bin', 'dsh'),
  'web', '--patch', join(import.meta.dirname, 'vertra.patch.yml'),
  '--no-open', '--host', backend.hostname, '--port', backend.port,
  '--public-url', config.origin, '--trusted-host', config.host,
], {
  cwd: workspace,
  env: { ...process.env, DSH_HOME: home, HARNESS_GIT_ROOT: join(workspace, 'github'), NO_COLOR: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
})

let stopping = false
let loginInode
const startup = setTimeout(() => stop('Harness did not announce its login URL within 120 seconds'), 120_000)

/** Close upgraded connections too. Let DSH flush the SQLite session before a forced stop. */
function stop(failure) {
  if (stopping) return
  stopping = true
  clearTimeout(startup)
  if (failure) {
    console.error(failure)
    process.exitCode = 1
  }
  server.close()
  for (const socket of sockets) socket.destroy()
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM')
    const deadline = setTimeout(() => child.kill('SIGKILL'), 8000)
    deadline.unref()
    child.once('exit', () => clearTimeout(deadline))
  }
  // A replacement container may already have published its own token on the shared volume.
  if (loginInode !== undefined && statSync(login, { throwIfNoEntry: false })?.ino === loginInode) {
    rmSync(login, { force: true })
  }
}

process.once('SIGTERM', () => stop())
process.once('SIGINT', () => stop())
child.once('error', error => stop('Cannot launch Harness: ' + error.code))
child.once('exit', (code, signal) => stop('Harness stopped unexpectedly: ' + (signal ?? code)))
server.once('error', error => stop('Cannot listen on the public port: ' + error.code))

// The profile prints a bearer URL. Keep it out of service logs, including on startup errors.
const prefix = 'dsh web: ' + config.origin + '/?token='
createInterface({ input: child.stdout }).on('line', line => {
  if (stopping || loginInode !== undefined || !line.startsWith(prefix)) return
  const token = line.slice(prefix.length)
  if (!/^[A-Za-z0-9_-]{43}$/u.test(token)) return stop('Unexpected DSH login format')
  clearTimeout(startup)
  const temporary = login + '.' + process.pid
  try {
    writeFileSync(temporary, token + '\n', { mode: 0o600, flag: 'wx' })
    loginInode = statSync(temporary).ino
    renameSync(temporary, login)
  } catch (error) {
    stop('Cannot save the private login token under data/: ' + error.code)
    return
  }
  server.listen(config.port, '0.0.0.0', () => {
    console.log('Harness ready at ' + config.origin + ' — read data/login.txt in the private Files panel.')
  })
})
createInterface({ input: child.stderr }).on('line', line => {
  // Forward error codes only. Arbitrary plugin messages may contain prompts or secrets.
  const code = line.match(/\b(?:ERR_[A-Z0-9_]+|EACCES|ENOSPC|EADDRINUSE|MODULE_NOT_FOUND|ENOENT)\b/u)
  if (code) console.error('Harness: ' + code[0])
})
