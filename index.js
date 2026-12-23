import { parseOrigin, integer } from './multi/common.js'
import { single } from './multi/single.js'

process.umask(0o077)
const env = process.env
if (!['single','portal'].includes(env.MULTI_ROLE || 'single'))
  throw Error('Use MULTI_ROLE=single na aplicação principal.')
const port = integer(env.PORT, 80, 1, 65535)
const app = await single({ origin: parseOrigin(env.DSH_PUBLIC_URL), env })
app.server.listen(port, '0.0.0.0', () => console.log('Portal do Harness pronto.'))
app.ready.then(() => console.log('Aplicação única. Modo de execução ' + app.engine + '.'))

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
