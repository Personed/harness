// Keep node-pty's stream, resize, encoding and lifecycle APIs. Only replace
// the allocation step when running inside the Vertra supervisor.
import { spawn } from 'node:child_process'
import { closeSync } from 'node:fs'
import { createRequire } from 'node:module'
import { constants } from 'node:os'
import { join } from 'node:path'

if (process.env.HARNESS_PTY==='1') {
  delete process.env.HARNESS_PTY
  const require=createRequire(import.meta.url)
  const guard=join(import.meta.dirname,'../../node_modules/.harness-bin/guard')
  const get=require('koffi').load(guard+'.so').func('int get_terminal(int *fds, unsigned short cols, unsigned short rows)')
  const native=require('node-pty/prebuilds/linux-x64/pty.node')
  native.fork=(file,args,variables,cwd,cols,rows,uid,gid,utf8,helper,onexit)=>{
    if (uid!==-1 || gid!==-1) throw Error('Unsupported terminal identity')
    const pair=new Int32Array(2)
    const status=get(pair,cols,rows)
    if (status!==0) throw Error('Failed to allocate terminal '+status)
    const [master,slave]=pair
    const env=Object.fromEntries(variables.map(s=>[s.slice(0,s.indexOf('=')),s.slice(s.indexOf('=')+1)]))
    try {
      const child=spawn(guard,['terminal',file,...args],{cwd,env,detached:true,stdio:[slave,slave,slave]})
      if (!child.pid) {
        child.on('error',()=>{})
        throw Error('Terminal failed to start')
      }
      child.on('exit',(code,signal)=>onexit(code??0,constants.signals[signal]??0))
      return {fd:master,pid:child.pid,pty:'private'}
    } catch(err) {
      closeSync(master)
      throw err
    } finally {closeSync(slave)}
  }
}
