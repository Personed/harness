import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import { fail, secret } from './common.js'

const root = join(import.meta.dirname, '..')
const binary = '/usr/bin/bwrap'
const childEnv = {
  HOME: '/volume', DSH_HOME: '/volume/dsh', PATH: '/tools:/usr/bin:/bin',
  HARNESS_MEMBER: '1', TMPDIR: '/tmp', LANG: 'C.UTF-8', UV_THREADPOOL_SIZE: '2', MALLOC_ARENA_MAX: '2', NO_COLOR: '1',
}

// Never expose the application root, portal database, other volumes or parent
// environment. Only this account sees its persistent workspace.
function sandbox() {
  const args = ['--new-session','--die-with-parent','--unshare-user','--disable-userns',
    '--unshare-pid','--unshare-uts','--unshare-ipc','--cap-drop','ALL',
    '--symlink','usr/bin','/bin','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64',
    '--dev','/dev','--proc','/proc','--tmpfs','/tmp','--ro-bind',process.execPath,'/tools/node']
  for (const path of ['/usr/bin','/usr/lib','/usr/lib64','/usr/libexec','/usr/share/git-core',
    '/etc/passwd','/etc/hosts','/etc/resolv.conf','/etc/nsswitch.conf','/etc/ssl/certs','/usr/share/ca-certificates'])
    if (existsSync(path)) args.push('--ro-bind', path, path)
  return args
}
export function supported(portalFile = join(root,'index.js')) {
  if (process.platform !== 'linux' || !existsSync(binary)) return false
  return spawnSync(binary, [...sandbox(), '--', '/tools/node', '-e',
    "if(require('fs').existsSync(process.argv[1]) || process.ppid !== 1) process.exit(1)", portalFile],
    { env: childEnv, stdio: 'ignore', timeout: 5000 }).status === 0
}
function exchange(port, key, host, token) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, headers: { host, 'x-harness-private': key }, path: '/?token=' + token, timeout: 6000, agent: false }, res => {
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
export function launch(entry, { origin, members }, onExit) {
  if (!/^[a-f0-9-]{36}$/.test(entry.uid)) fail(403)
  const volume = join(members, entry.uid)
  mkdirSync(volume, { recursive: true, mode: 0o700 })
  if (realpathSync(volume) !== volume) fail(403)
  const key = secret()
  const host = new URL(origin).host
  const args = sandbox()
  for (const name of ['node_modules','package.json','vertra.patch.yml','login','dreaming','multi/boot.mjs'])
    args.push('--ro-bind', join(root, name), '/srv/' + name)
  args.push('--bind', volume, '/volume', '--chdir', '/srv', '--',
    '/tools/node', '--max-old-space-size=192', '--max-semi-space-size=2', '--optimize-for-size',
    '--import', '/srv/multi/boot.mjs', '/srv/node_modules/.bin/dsh', 'web', '--patch', '/srv/vertra.patch.yml',
    '--no-open', '--host', '127.0.0.1', '--port', '0', '--public-url', origin + entry.path, '--trusted-host', host)
  const child = spawn(binary, args, { detached: true, stdio: ['ignore','pipe','pipe'],
    env: { ...childEnv, DSH_PUBLIC_URL: origin, HARNESS_PRIVATE_KEY: key } })
  child.stderr.resume()
  const exited = new Promise(resolve => {
    child.once('error', resolve)
    child.once('exit', resolve)
  })
  const ready = new Promise((resolve, reject) => {
    const prefix = 'dsh web: ' + origin + entry.path + '?token='
    const timer = setTimeout(() => reject(Error('Tempo de inicialização excedido.')), 65000)
    let port, buffer = ''
    // The greeting contains the DSH secret. Do not log or return it to the client.
    const read = chunk => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop().slice(-2048)
      for (const line of lines) {
        if (!port && /^harness port [0-9]{1,5}$/.test(line)) port = Number(line.split(' ')[2])
        if (!line.startsWith(prefix) || !port) continue
        child.stdout.off('data', read)
        child.stdout.resume()
        clearTimeout(timer)
        const token = line.slice(prefix.length).trim()
        if (!/^[\w-]{43}$/.test(token)) return reject(Error('Invalid host greeting'))
        exchange(port, key, host, token).then(cookie => resolve({ port, key, cookie }), reject)
        return
      }
    }
    child.stdout.on('data', read)
    exited.then(() => {
      clearTimeout(timer)
      reject(Error('Host stopped'))
      onExit()
    })
  })
  async function stop() {
    // Terminating the namespace init also reaps background terminal processes.
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 3000)
    await exited
    clearTimeout(timer)
  }
  return { ready, stop }
}
