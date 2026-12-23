import './terminal.js'
// This code runs only after the kernel has isolated the account. In
// particular the parent process must never follow workspace symlinks.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
process.umask(0o077)
const cwd = join(process.env.HOME,'workspace')
for (const dir of [cwd,process.env.DSH_HOME,process.env.TMPDIR]) mkdirSync(dir,{recursive:true,mode:0o700})
process.chdir(cwd)
