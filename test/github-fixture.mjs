/** Fixture loaded only in the test host. Exercise the Git CLI with a disposable local origin. */
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(process.env.HOME, 'test-tools')
const seed = join(dir, 'seed')
if (!process.env.PATH.startsWith(dir + ':')) {
  mkdirSync(dir, { recursive: true })
  execFileSync('git', ['init','--template=','-b','main',seed])
  execFileSync('git', ['-c','user.email=test@example.invalid','-c','user.name=Test','commit','--allow-empty','-m','seed'], { cwd: seed })
  writeFileSync(join(dir, 'git'), [
    '#!/usr/bin/env node',
    'import { execFileSync } from "node:child_process"',
    'const args = process.argv.slice(2)',
    'const remote = "https://github.com/sample/project.git"',
    'if (args.includes("push") || args.includes("fetch") && !args.includes(remote)) process.exit(1)',
    'process.env.PATH = process.env.PATH.split(":").slice(1).join(":")',
    'process.env.GIT_ALLOW_PROTOCOL = "file"',
    'execFileSync("git", args.map(a => a === remote ? import.meta.dirname + "/seed" : a), {stdio:"inherit"})',
  ].join('\n'), { mode: 0o700 })
  process.env.PATH = dir + ':' + process.env.PATH
}

const local = globalThis.fetch
const main = 'c'.repeat(40)
const head = 'd'.repeat(40)
const issue = { number: 7, title: 'Ajustar lista de modelos', body: 'Mostrar todos os provedores.', user:{ login: 'sample' } }
const run = { id: 9, display_title:'Verificar build', name:'Tests', head_branch:'main', head_sha:main, conclusion:'failure' }
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://api.github.com/')) return local(url, init)
  const path = new URL(url).pathname.replace(/^\/repos\/sample\/project/, '')
  switch (path) {
    case '/user/repos': return Response.json([{ full_name:'sample/project', private:true }])
    case '': return Response.json({ default_branch:'main', private:true })
    case '/branches': return Response.json([{ name:'main' },{ name:'feature' }])
    case '/branches/main': return Response.json({ commit:{ sha:main } })
    case '/branches/feature': return Response.json({ commit:{ sha:head } })
    case '/compare/' + main + '...' + head:
      return Response.json({ ahead_by:1, behind_by:0, files:[{ filename:'demo.js', additions:1, deletions:0, patch:'+test()' }] })
    case '/issues': return Response.json([issue])
    case '/issues/7': return Response.json(issue)
    case '/pulls': {
      if (init.method === 'GET') return Response.json([])
      const pr = JSON.parse(init.body)
      if (pr.title === 'Alterações de feature' && pr.draft && pr.head === 'feature' && pr.base === 'main' &&
          pr.body.includes('demo.js')) return Response.json({ number:8 })
      break
    }
    case '/actions/runs': return Response.json({ workflow_runs:[run] })
    case '/actions/runs/9/jobs': return Response.json({ jobs:[{ name:'Web', conclusion:'failure',
      steps:[{ name:'Validar tipos', conclusion:'failure' }] }] })
  }
  return new Response(null, { status:404 })
}
