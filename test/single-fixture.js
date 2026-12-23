import { mkdtempSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { single } from '../multi/single.js'
import { admin, people, site, send } from './multi-fixture.js'

export async function fixture(t, extra = {}, options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'single-harness-'))
  const env = { MULTI_ADMIN_EMAIL: admin.email, MULTI_ADMIN_PASSWORD: admin.password, MULTI_ENGINE: 'web',
    MULTI_POOL: 'deleted', MULTI_PROVISION: 'pool', VERTRA_API_KEY: 'unused', ...extra }
  let service, port
  async function start() {
    service = await single({ origin: site, dir, env, ...options })
    service.server.listen(0, '127.0.0.1')
    await once(service.server, 'listening')
    port = service.server.address().port
    await service.ready
  }
  await start()
  t.after(async () => {
    await service.close()
    rmSync(dir, { force: true, recursive: true })
  })
  const req = (...args) => send(port, site, ...args)
  const api = (op, data, cookie) => req('/api/' + op, data, cookie)
  async function register(i) {
    const { cookie } = await api('register', people[i])
    const { json: { me } } = await api('state', null, cookie)
    return { ...me, cookie }
  }
  return { dir, req, api, register, get engine() { return service.engine }, get port() { return port },
    async restart() {
      await service.close()
      delete env.MULTI_ADMIN_PASSWORD
      delete env.MULTI_ADMIN_EMAIL
      await start()
    } }
}
