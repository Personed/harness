import { platform } from './multi/platform.js'
import { integer, parseOrigin } from './multi/common.js'
import { portal } from './multi/portal.js'

process.umask(0o077)
const env = process.env
console.log("Harness native preflight " + JSON.stringify(platform()))
const app = await portal({ origin: parseOrigin(env.DSH_PUBLIC_URL), env })
app.server.listen(integer(env.PORT, 80, 1, 65535), '0.0.0.0', () => console.log('Harness web pronto'))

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
