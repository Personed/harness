import { platform } from './multi/platform.js'
import { integer, parseOrigin } from './multi/common.js'
import { portal } from './multi/portal.js'

process.umask(0o077)
const env = process.env
const host = platform()
console.log('Harness native preflight ' + JSON.stringify(host))
const app = await portal({ origin: parseOrigin(env.DSH_PUBLIC_URL), env })
app.server.listen(integer(env.PORT, 80, 1, 65535), '0.0.0.0', () => console.log('Harness web pronto'))

if (host.landlock === 'full') {
  import('./multi/native/probe.js').then(({ checkTools }) => checkTools())
    .then(tools => console.log('Harness native tools ' + JSON.stringify(tools)))
    .then(async () => console.log('Harness native host ' + JSON.stringify(await (await import('./multi/native/verify.js')).verifyHost())))
    .catch(error => console.warn('Harness native check failed', error.code || (error.message.startsWith('Native host') ? error.message : error.name)))
}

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
