// Generate launchers from trusted, read-only inputs, never account files.
// Vertra can retain node_modules across Git updates. Check the current sources.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from '../common.js'
import { root, guard, bin } from './system.js'

export function prepare() {
  if (process.platform !== 'linux' || process.arch !== 'x64') throw Error('Linux x64 required')
  const source = join(root,'multi/native/guard.c')
  const pty = join(root,'multi/native/pty.c')
  const version = digest(Buffer.concat([readFileSync(source),readFileSync(pty)]))
  mkdirSync(bin,{recursive:true,mode:0o700})
  if (!existsSync(guard) || !existsSync(guard+'.so') || !existsSync(guard+'.version') || readFileSync(guard+'.version','utf8')!==version) {
    for (const [target,args] of [[guard,[source]],[guard+'.so',['-shared','-fPIC']]]) {
      execFileSync('cc',['-O2','-Wall','-Wextra',...args,pty,'-lutil','-o',target+'.new'],{
        env:{PATH:'/usr/local/bin:/usr/bin:/bin',LANG:'C'},timeout:20000,stdio:'pipe'})
      renameSync(target+'.new',target)
    }
    writeFileSync(guard+'.version',version)
  }
}
