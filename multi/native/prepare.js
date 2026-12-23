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
  const version = digest(readFileSync(source))
  mkdirSync(bin,{recursive:true,mode:0o700})
  if (!existsSync(guard) || !existsSync(guard+'.version') || readFileSync(guard+'.version','utf8')!==version) {
    execFileSync('cc',['-O2','-Wall','-Wextra',source,'-o',guard+'.new'],{
      env:{PATH:'/usr/local/bin:/usr/bin:/bin',LANG:'C'},timeout:20000,stdio:'pipe'})
    renameSync(guard+'.new',guard)
    writeFileSync(guard+'.version',version)
  }
}
