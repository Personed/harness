// npm can unpack hundreds of cached tarballs at once. This Linux deployment
// materializes the exact npm v3 lock tree in small batches, then uses npm for
// linking and native lifecycle scripts. No resolution or registry fallback.
import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { extract } from 'tar'

const root = join(import.meta.dirname,'..')
const lock = JSON.parse(await readFile(join(root,'package-lock.json'),'utf8'))
const os = process.platform, cpu = process.arch
const libc = process.report.getReport().header.glibcVersionRuntime ? 'glibc' : 'musl'
if (lock.lockfileVersion !== 3 || os !== 'linux' || cpu !== 'x64') throw Error('Use Linux x64 e lockfile v3.')
const supports = (choices, value) => !choices || choices.includes(value)
const packages = Object.entries(lock.packages).filter(([dir,p])=> {
  if (!dir || !p.dev) return false // Portal dependencies are already installed.
  if (!/^(?:node_modules\/(?:@[\w.-]+\/)?[\w.-]+\/)*node_modules\/(?:@[\w.-]+\/)?[\w.-]+$/.test(dir) ||
      dir.split('/').some(s=>s==='.'||s==='..') || new URL(p.resolved).origin!=='https://registry.npmjs.org' ||
      !/^sha512-[A-Za-z0-9+/]{86}==$/.test(p.integrity)) throw Error('Invalid lock entry: '+dir)
  const matches=supports(p.os,os)&&supports(p.cpu,cpu)&&supports(p.libc,libc)
  if (!matches && !p.optional) throw Error('Incompatible package: '+dir)
  return matches
})

async function download(pkg, path) {
  for (let attempt=0; ; attempt++) {
    const hash = createHash('sha512')
    try {
      const response = await fetch(pkg.resolved,{redirect:'error',signal:AbortSignal.timeout(180000)})
      if (!response.ok) { await response.body?.cancel(); throw Error('Registry HTTP '+response.status) }
      await pipeline(response.body,new Transform({ transform(data,enc,cb) {
        hash.update(data)
        cb(null,data)
      }}),createWriteStream(path,{flags:'wx',mode:0o600}))
    } catch (err) {
      if (attempt>=2) throw err
      await rm(path,{force:true})
      await delay(1000*(attempt+1))
      continue
    }
    if ('sha512-'+hash.digest('base64')!==pkg.integrity) throw Error('Integrity mismatch')
    return
  }
}

async function unpack([dir,pkg]) {
  const path=join(root,dir), temp=await mkdtemp(join(root,'node_modules','.extract-'))
  try {
    const file=join(temp,'package.tgz'), dest=join(temp,'files')
    await download(pkg,file)
    await mkdir(dest)
    await extract({file,cwd:dest,strip:1,strict:true,preservePaths:false,
      filter:(_,entry)=>['File','Directory','OldFile','ContiguousFile'].includes(entry.type)})
    if (JSON.parse(await readFile(join(dest,'package.json'),'utf8')).version!==pkg.version)
      throw Error('Unexpected package version')
    await mkdir(dirname(path),{recursive:true})
    await rm(path,{recursive:true,force:true})
    await rename(dest,path)
  } catch (err) {
    throw new Error('Package installation failed for '+dir,{cause:err})
  } finally {
    await rm(temp,{recursive:true,force:true})
  }
}

let count=0
const depth=([name])=>name.split('node_modules/').length-1
for (let level=1; level<=Math.max(...packages.map(depth)); level++) {
  const queue=packages.filter(item=>depth(item)===level)
  let failed
  const install=async()=>{
    while (queue.length && !failed) {
      const item=queue.shift()
      try { await unpack(item) } catch(err) { failed=err; return }
      if (++count%100===0 || count===packages.length) console.log('Pacotes verificados: '+count+'/'+packages.length)
    }
  }
  await Promise.all(Array.from({length:3},install))
  if (failed) throw failed
}
