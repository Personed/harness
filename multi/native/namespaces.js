// Local Linux hosts with unprivileged user namespaces can use Bubblewrap.
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { root, packageFiles } from './system.js'

export function bubblewrap(volume, command) {
  const args = ['/usr/bin/bwrap','--new-session','--die-with-parent','--unshare-user','--disable-userns',
    '--unshare-pid','--unshare-uts','--unshare-ipc','--cap-drop','ALL','--dev','/dev','--proc','/proc',
    '--symlink','usr/bin','/bin','--symlink','usr/lib','/lib','--symlink','usr/lib64','/lib64','--tmpfs','/tmp']
  const prefix = dirname(dirname(process.execPath))
  const paths = ['/usr/bin','/usr/lib','/usr/lib64','/usr/libexec','/usr/share','/usr/include',
    '/etc/resolv.conf','/etc/hosts','/etc/ssl/certs','/etc/passwd','/etc/group','/etc/nsswitch.conf',
    '/etc/ld.so.cache','/etc/alternatives','/etc/fonts','/etc/localtime',
    ...packageFiles.map(p=>join(root,p))]
  if (prefix !== '/usr') paths.push(join(prefix,'bin'),join(prefix,'lib'))
  for (const path of paths) if (existsSync(path)) args.push('--ro-bind',path,path)
  return [...args, '--bind',volume,volume,'--chdir',volume,'--',...command]
}
