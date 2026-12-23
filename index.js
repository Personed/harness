import { integer, parseOrigin } from './multi/common.js'
import { portal } from './multi/portal.js'
import { checkTools } from './multi/native/probe.js'
import { verifyHost } from './multi/native/verify.js'
import { landlock } from './multi/native/system.js'
import { bubblewrap } from './multi/native/namespaces.js'
import { platform } from './multi/platform.js'

process.umask(0o077)
const env = process.env
const origin = parseOrigin(env.DSH_PUBLIC_URL)
const host = platform()
const isolate = host.landlock==='full' ? landlock : host.namespaces && host.tools.includes('bwrap') ? bubblewrap : null
if (!isolate) throw Error('O Linux precisa oferecer isolamento para o Harness.')
if (isolate===landlock) {
  const tools=await checkTools()
  console.log('Harness native tools '+JSON.stringify(tools))
  if (tools.fs!==true || tools.pty!==true || tools.abi<6) throw Error('Falha no isolamento ou terminal do Harness.')
}
const app = await portal({origin,env,isolate})
app.server.listen(integer(env.PORT,80,1,65535),'0.0.0.0',()=>{
  console.log('Harness nativo pronto · '+host.memoryMiB+' MiB · '+isolate.name+' · entrada direta')
})

verifyHost(isolate).then(checks=>console.log('Harness native host '+JSON.stringify(checks)))
  .catch(error=>console.error('Harness native check failed',error.code || error.name))

let closing=false
async function stop() {
  if (closing) return
  closing=true
  const end=setTimeout(()=>process.exit(1),12000)
  end.unref()
  await app.close()
  clearTimeout(end)
}
process.once('SIGTERM',stop)
process.once('SIGINT',stop)
