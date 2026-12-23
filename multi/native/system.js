// The HTTP server never exports its environment to DSH. Resolve only
// known system paths, never a path provided by an account.
import { existsSync, realpathSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { grantArgs, launcherPath } from '@deepseek-ai/node-addon-system/landlock-run'

export const root = resolve(import.meta.dirname, '../..')
export const bin = join(root,'node_modules/.harness-bin')
export const guard = join(bin,'guard')
export const packageFiles = ['node_modules','package.json','vertra.patch.yml','login','dreaming','multi/native']
const path = [...new Set([dirname(process.execPath), '/usr/local/bin','/usr/bin','/bin'])].join(':')
export const system = [
  '/bin','/sbin','/usr/bin','/usr/sbin','/usr/lib','/usr/lib64','/usr/libexec','/usr/share','/usr/include',
  '/usr/local/bin','/usr/local/lib','/usr/local/include','/usr/local/share','/lib','/lib64',
  '/etc/passwd','/etc/group','/etc/hosts','/etc/hostname','/etc/resolv.conf','/etc/nsswitch.conf',
  '/etc/ssl/certs','/etc/ssl/openssl.cnf','/etc/ld.so.cache','/etc/fonts','/etc/localtime','/etc/os-release','/etc/alternatives',
  '/etc/gitconfig','/etc/mime.types','/etc/protocols','/etc/services','/etc/ca-certificates',
  '/proc/cpuinfo','/proc/meminfo','/proc/stat','/proc/uptime','/proc/sys/kernel/random/uuid',
  '/sys/devices/system/cpu','/sys/fs/cgroup/memory.max','/sys/fs/cgroup/memory.current',
  '/sys/fs/cgroup/memory.stat','/sys/fs/cgroup/cpu.max',process.execPath,
].filter(p => existsSync(p))
export const devices = ['/dev/null','/dev/zero','/dev/random','/dev/urandom','/dev/tty','/dev/ptmx']
  .filter(p => existsSync(p))

export function environment(volume, origin, temp=join(volume,'tmp')) {
  return { HOME:volume, TMPDIR:temp, npm_config_cache:join(temp,'npm-cache'), DSH_HOME:join(volume,'dsh'),
    DSH_PUBLIC_URL:origin, PATH:join(volume,'.local/bin') + ':' + path, SHELL:'/bin/bash',
    npm_config_prefix:join(volume,'.local'), XDG_CACHE_HOME:join(volume,'.cache'),
    LANG:'C.UTF-8', NO_COLOR:'1', UV_THREADPOOL_SIZE:'2', MALLOC_ARENA_MAX:'2' }
}

export function landlock(volume, command, temp) {
  const readOnly = [...system, ...packageFiles.map(p=>join(root,p))]
  const data = resolve(volume,'../..')
  for (const p of system) {
    const dir = realpathSync(p)
    if (root.startsWith(dir + sep) || data.startsWith(dir + sep) || root === dir || data === dir)
      throw Error('Unexpected system directory')
  }
  const readWrite=[...devices,volume]
  if (temp) readWrite.push(temp)
  return [guard,'supervise',launcherPath(),...grantArgs({readOnly,readWrite}),
    '--',guard,'confine',...command]
}
