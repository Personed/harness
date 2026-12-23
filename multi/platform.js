// Startup capability check for the native host. Only log public tool names
// and limits, never paths, credentials, child output or account data.
import { spawnSync } from 'node:child_process'
import { existsSync, statfsSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { probe } from '@deepseek-ai/node-addon-system/landlock-run'

export function platform() {
  const paths = (process.env.PATH || '/bin:/usr/bin').split(delimiter).filter(p => p.startsWith('/'))
  const tools = ['bash','git','npm','pnpm','python3','cc','bwrap','unshare','setpriv','chroot','rg','tar','curl']
    .filter(tool => paths.some(dir => existsSync(join(dir, tool))))
  const env = { PATH: paths.join(delimiter), LANG: 'C' }
  const runs = (file,args,options = {}) => spawnSync(file,args,{ env, stdio:'ignore', timeout:3000, ...options }).status === 0
  const namespaces = tools.includes('unshare') && runs('unshare',['--user','--map-root-user','--mount','--pid','--fork','true'])
  const separateUsers = process.getuid?.() === 0 && runs('/bin/true', [], { uid: 65534, gid: 65534 })
  let free
  try {
    const fs = statfsSync('.')
    free = Math.floor(fs.bavail * fs.bsize / 1048576)
  } catch {}
  return { arch:process.arch, node:process.versions.node, tools, namespaces, separateUsers,
    landlock:probe(), memoryMiB:Math.round(process.constrainedMemory()/1048576), freeMiB:free }
}
