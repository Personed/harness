/** Public portal and tenant runtime are different Vertra applications. */
import { parseOrigin, integer } from './multi/common.js'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
process.umask(0o077)
const env = process.env
const port = integer(env.PORT, 80, 1, 65535)
const role = env.MULTI_ROLE ?? 'portal'
const checking = ['portal-check','worker-check'].includes(role)
const mode = checking ? role.slice(0,-6) : role
if (checking && ['portal','tenant'].some(name=>existsSync(join('data',name))))
  throw Error('A validação temporária exige uma instalação nova.')
const trial = checking ? mkdtempSync(join(tmpdir(),'harness-check-')) : null
const dir = trial ? join(trial, mode === 'portal' ? 'portal' : 'tenant') : undefined
let app
if (mode === 'portal') {
  const { portal } = await import('./multi/portal.js')
  app = await portal({ origin: parseOrigin(env.DSH_PUBLIC_URL), env, dir })
} else if (mode === 'worker') {
  if (port === 3080) throw Error('A porta 3080 é reservada ao Harness local.')
  const { prepareWorker } = await import('./multi/install.js')
  await prepareWorker(port)
  if (checking) {
    const { checkBrowser } = await import('./login/preflight.js')
    console.log('Chromium preflight: ' + await checkBrowser().catch(() => 'unavailable'))
  }
  const { worker } = await import('./multi/worker.js')
  app = await worker({ portalURL: parseOrigin(env.MULTI_PORTAL_URL), key: env.MULTI_WORKER_KEY, env, dir })
} else throw new Error('MULTI_ROLE must be portal or worker')
app.server.listen(port, '0.0.0.0', () => console.log('Harness ' + role + ' pronto'))
let closing = false
async function stop() {
  if (closing) return
  closing = true
  const end = setTimeout(() => process.exit(1), 12000)
  end.unref()
  await app.close()
  if (trial) rmSync(trial, {recursive:true,force:true})
  clearTimeout(end)
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
