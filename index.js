/** Public portal and tenant runtime are different Vertra applications. */
import { parseOrigin, integer } from './multi/common.js'
process.umask(0o077)
const env = process.env
const port = integer(env.PORT, 80, 1, 65535)
const mode = env.MULTI_ROLE ?? 'portal'
let app
if (mode === 'portal') {
  const { portal } = await import('./multi/portal.js')
  app = await portal({ origin: parseOrigin(env.DSH_PUBLIC_URL), env })
} else if (mode === 'worker') {
  if (port === 3080) throw Error('A porta 3080 é reservada ao Harness local.')
  const { worker } = await import('./multi/worker.js')
  app = await worker({ portalURL: parseOrigin(env.MULTI_PORTAL_URL), key: env.MULTI_WORKER_KEY, env })
} else throw new Error('MULTI_ROLE must be portal or worker')
app.server.listen(port, '0.0.0.0', () => console.log('Harness ' + mode + ' pronto'))
let closing = false
async function stop() {
  if (closing) return
  closing = true
  const end = setTimeout(() => process.exit(1), 12000)
  end.unref()
  await app.close()
  clearTimeout(end)
}
process.once('SIGTERM', stop)
process.once('SIGINT', stop)
