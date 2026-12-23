import { existsSync, readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const root = join(import.meta.dirname,'..')
export const marker = join(root,'node_modules/.harness-ready')
export function installStamp() {
  const hash = createHash('sha256')
  for (const name of ['package-lock.json','multi/postinstall.js','login/install.js','components/build.js',
    ...['patches','components/ui'].flatMap(d=>readdirSync(join(root,d)).filter(p=>!['layout.module.css','demo.tsx'].includes(p)).sort().map(p=>join(d,p)))])
    hash.update(name).update(readFileSync(join(root,name)))
  return hash.digest('hex')
}
async function run(cmd,args,more={}) {
  const child = spawn(cmd,args,{cwd:root,stdio:'inherit',env:{
    PATH:process.env.PATH, HOME:process.env.HOME, LANG:'C.UTF-8', UV_THREADPOOL_SIZE:'2', MALLOC_ARENA_MAX:'2',
    NODE_OPTIONS:'--max-old-space-size=160 --max-semi-space-size=3',
    ...more,
  }})
  const [code] = await once(child,'exit')
  if (code !== 0) throw Error('Falha ao preparar a instalação do Harness.')
}
export async function prepareWorker(port) {
  if (existsSync(marker) && existsSync(join(root,'node_modules/.bin/dsh')) && readFileSync(marker,'utf8')===installStamp()) return
  const busy=createServer((req,res)=>{
    const health=req.url==='/healthz'
    res.writeHead(health?200:503,{'Content-Type':'text/plain; charset=utf-8','Retry-After':'20','Cache-Control':'no-store'})
    res.end(health?'starting':'Preparando seu ambiente. Aguarde a liberação pelo portal.')
  })
  busy.listen(port,'0.0.0.0')
  await once(busy,'listening')
  try {
    console.log('Preparando as dependências exclusivas do ambiente.')
    // Cached tarballs bypass the HTTP connection limit and npm may unpack the
    // full dependency graph in parallel. Keep this installation cache isolated.
    const cache=mkdtempSync(join(tmpdir(),'harness-install-'))
    try {
      await run('npm',['ci','--include=dev','--no-audit','--no-fund','--maxsockets=2','--cache',cache],{HARNESS_DEFER_BUILD:'1'})
    } finally { rmSync(cache,{recursive:true,force:true}) }
    await run(process.execPath,['multi/postinstall.js'])
    if (!existsSync(marker)) throw Error('Instalação incompleta.')
  } finally {
    await new Promise(resolve=>{busy.close(resolve);busy.closeAllConnections()})
  }
}
