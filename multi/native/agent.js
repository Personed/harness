// Exercise the exact workspace-write sandbox provider used by the DSH Bash
// tool. The caller owns an empty test directory. No user prompt or API key.
import { Context } from '@deepseek-ai/cordis'
import { LocalSandboxProvider } from '@deepseek-ai/dsh-sandbox-local'
import { resolveRgPath } from '@deepseek-ai/dsh-util-ripgrep'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export async function agentCheck(dir,env) {
  const result = {agentBash:false,search:false,npmInstall:false}
  const cwd=join(dir,'workspace')
  mkdirSync(cwd,{recursive:true})
  writeFileSync(join(cwd,'example.txt'),'native-check\n')
  const exec=(file,args)=>execFileSync(file,args,{env,cwd,encoding:'utf8',timeout:9000,stdio:'pipe'}).trim()
  try {
    result.search=exec(await resolveRgPath(),['--fixed-strings','native-check','example.txt'])==='native-check'
  } catch {}
  const ctx=new Context()
  try {
    const sandbox=new LocalSandboxProvider(ctx,{runnerCommand:[],runnerFailureSignatures:[],probeTimeoutMs:3000})
    const command=async script=>{
      const {argv,enforcement}=await sandbox.confine(['/bin/bash','-c',script],{mode:'workspace-write',workspaceRoot:cwd})
      if (enforcement!=='full') throw Error('Incomplete agent isolation')
      return exec(argv[0],argv.slice(1))
    }
    result.agentBash=await command('set -e; python3 -c "print(6*7)" > result.txt; cat result.txt')==='42'
    mkdirSync(join(cwd,'pkg'))
    writeFileSync(join(cwd,'pkg','package.json'),'{"name":"fixture","version":"1.0.0"}')
    writeFileSync(join(cwd,'package.json'),'{"name":"project","version":"1.0.0"}')
    result.npmInstall=await command('set -e; npm install --ignore-scripts --offline --no-audit --no-fund ./pkg > /dev/null; node -p "require(\'fixture/package.json\').name"')==='fixture'
  } catch {
    // Log only the boolean results. Never print subprocess arguments or output.
  }
  return result
}
