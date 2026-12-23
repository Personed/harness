import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { digest, fail, parseOrigin, secret } from './common.js'

const root = join(import.meta.dirname, '..')
// Distribute only the code needed by the worker, never the portal's data or environment.
export async function workerZip(ram) {
  const packed = join(root, 'multi', 'worker-' + ram + '.bin')
  if (existsSync(packed)) return readFileSync(packed)
  if (!existsSync(join(root, 'vertra.patch.yml'))) throw Error('Regenere o pacote para a memória configurada.')
  const { zipSync } = await import('fflate')
  const entries = Object.create(null)
  for (const path of [
    'LICENSE', 'index.js', 'package.json', 'package-lock.json', 'vertra.patch.yml',
    'multi/common.js', 'multi/worker.js', 'multi/runtime.js', '.npmrc', 'multi/install.js', 'multi/postinstall.js', 'multi/dependencies.js',
    'components/build.js',
    'components/ui/layout.css',
    'components/ui/model-selector.tsx',
    'components/ui/provider-icons.tsx',
    'components/ui/select.module.css',
    'components/ui/select.tsx',
    'dreaming/client.js',
    'dreaming/engine.js',
    'dreaming/index.js',
    'dreaming/memory.js',
    'dreaming/package.json',
    'dreaming/policy.js',
    'dreaming/router.js',
    'login/browser.js',
    'login/client.js',
    'login/host.js',
    'login/install.js',
    'login/memory.js',
    'login/paths.js',
    'login/preflight.js',
    'login/session.js',
    'login/viewer.html',
    'login/viewer.js',
    'login/worker.js',
    'patches/@deepseek-ai+dsh-client-remote-connection+0.3.0-rc.4.patch',
    'patches/@deepseek-ai+dsh-client-ui-settings-models+0.3.0-rc.4.patch',
    'patches/@deepseek-ai+dsh-llm-pi-ai+0.3.0-rc.4.patch',
    'patches/@deepseek-ai+dsh-upstream-skills+0.3.0-rc.4.patch',
  ]) entries[path] = readFileSync(join(root, path))
  entries['vertracloud.config'] = Buffer.from('NAME=Harness Worker\nLANGUAGE=javascript\nVERSION=26\nMEMORY=' +
    ram + '\nMAIN=index.js\nSTART=node --max-old-space-size=80 index.js\nAUTORESTART=true\n')
  return Buffer.from(zipSync(entries, { level: 6 }))
}
export async function createApp({ apiKey, origin, key, ram, id, region }, request = fetch) {
  const data = new FormData()
  const variables = { MULTI_ROLE: 'worker', MULTI_WORKER_KEY: key, MULTI_PORTAL_URL: origin }
  for (const [name, value] of Object.entries({
    name: 'Harness-' + id.slice(0, 12), memory: String(ram), main: 'index.js', language: 'javascript',
    version: '26', subdomain: 'random', auto_restart: 'true', start: 'node --max-old-space-size=80 index.js',
    envs: JSON.stringify(Object.entries(variables).map(([key, value]) => ({ key, value }))),
  })) data.set(name, value)
  if (region) data.set('region', region)
  data.set('file', new Blob([await workerZip(ram)], { type: 'application/zip' }), 'harness.zip')
  const res = await request('https://api.vertracloud.app/v1/apps', {
    method: 'POST', body: data, headers: { Authorization: 'Bearer ' + apiKey },
    redirect: 'error', signal: AbortSignal.timeout(45000),
  })
  if (!res.ok) {
    const error = new Error('Vertra HTTP ' + res.status)
    error.refused = [400,401,402,403,404,413,422,429].includes(res.status)
    throw error
  }
  const app = (await res.json()).response
  if (!app?.id || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.vertraweb\.app$/.test(app.subdomain)) throw Error('App result')
  return { app: app.id, origin: parseOrigin('https://' + app.subdomain) }
}

// Each worker is bound once. Never give a previously used machine to someone else.
export function provider(db, config, create = createApp) {
  const { apiKey, origin, ram, slots, region, auto } = config
  const inFlight = new Set()
  const used = url => !!db.get('SELECT 1 FROM workers WHERE origin=? UNION ALL SELECT 1 FROM retired WHERE origin=?',url,url)
  const pool = config.pool
  for (const [hash, item] of pool) {
    if (used(item.origin)) pool.delete(hash)
    else if (db.get('SELECT 1 FROM workers WHERE keyhash=?',hash)) throw Error('Chave já vinculada.')
  }
  const reserved = url => used(url) || [...pool.values()].some(item=>item.origin===url)
  const online = item => item.seen > 0 && Date.now() - item.seen < 35000
  const standby = () => [...pool.values()].map(item => ({ origin: item.origin, online: online(item) }))
  const available = () => [...pool.entries()].find(([,item]) => online(item))
  function capacity() {
    const { n, used } = db.get('SELECT count(*) n, coalesce(sum(ram),0) used FROM workers')
    return Math.max(0, Math.min(slots - n, Math.floor((config.budget - 512 - used) / ram)))
  }
  const unallocated = () => Math.max(0,capacity()-pool.size)
  function assign(uid, [hash,item]) {
    db.run("INSERT INTO workers(id,uid,origin,keyhash,state,ram) VALUES(?,?,?,?,'connecting',?)",
      item.id,uid,item.origin,hash,item.ram)
    pool.delete(hash)
  }
  function approve(uid) {
    if (config.autoPool) fail(409, 'Os ambientes são atribuídos por ordem de chegada.')
    const row = db.user(uid)
    if (!row?.requested || row.role !== 'member' || row.disabled || db.worker(uid))
      fail(409, 'A conta precisa ter uma solicitação pendente.')
    const entry = available()
    if (!entry || !capacity()) fail(409, 'Não há ambientes livres conectados.')
    assign(uid, entry)
  }
  function reserve(uid, url, actor) {
    if (!unallocated()) fail(409, 'Todos os contêineres estão reservados.')
    const row = db.user(uid)
    if (!row || row.role !== 'member' || row.disabled || db.worker(uid)) fail(409, 'Conta indisponível.')
    if (url && (url === origin || reserved(url))) fail(409, 'Domínio já reservado.')
    const id = randomUUID(), key = secret()
    db.run('INSERT INTO workers(id,uid,origin,keyhash,state,ram) VALUES(?,?,?,?,?,?)',
      id, uid, url, digest(key), url ? 'connecting' : 'building', ram)
    db.audit(actor, 'worker.reserved', uid)
    return { id, key }
  }
  function manual(uid, input, actor) {
    let url
    try { url = parseOrigin(input) } catch { fail(400, 'Use a origem HTTPS da nova aplicação.') }
    const { key } = reserve(uid, url, actor)
    return { MULTI_ROLE: 'worker', MULTI_WORKER_KEY: key, MULTI_PORTAL_URL: origin }
  }
  function rotate(uid, actor) {
    const row = db.worker(uid)
    if (!row?.origin || db.user(uid).disabled) fail(409, 'Aplicação indisponível.')
    const key = secret()
    db.run("UPDATE workers SET keyhash=?, state='connecting',seen=NULL,rss=NULL WHERE uid=?", digest(key), uid)
    db.audit(actor, 'worker.rotated', uid)
    return { MULTI_ROLE: 'worker', MULTI_WORKER_KEY: key, MULTI_PORTAL_URL: origin }
  }
  // The operator must remove the application first. Keep its old origin unusable forever.
  function retire(uid, url) {
    const w = db.worker(uid)
    if (!w?.origin || w.origin !== url || !db.user(uid).disabled ||
      (w.seen && Date.now() - w.seen < 35000)) fail(409, 'Suspenda a conta, remova a aplicação na Vertra e confirme o domínio após 35 segundos sem conexão.')
    db.run('BEGIN IMMEDIATE')
    try {
      db.run('INSERT INTO retired VALUES(?,?,?)',url,uid,Date.now())
      db.run('DELETE FROM workers WHERE uid=?',uid)
      db.run('COMMIT')
    } catch (err) {
      db.run('ROLLBACK')
      throw err
    }
  }
  function provision(uid, actor) {
    if (!apiKey) fail(409, 'Configure a integração da Vertra ou vincule uma aplicação dedicada.')
    if (inFlight.size) fail(409, 'Há uma instalação em andamento.')
    const { id, key } = reserve(uid, null, actor)
    const task = (async () => {
      try {
        const app = await create({ origin, key, ram, id, apiKey, region })
        if (app.origin === origin || reserved(app.origin)) throw Error('Already used')
        db.run("UPDATE workers SET origin=?,app=?,state='connecting' WHERE id=?", app.origin, app.app, id)
        db.audit(actor, 'worker.created', uid)
      } catch (error) {
        // An ambiguous response must not cause a second application to be created.
        const reason = error.refused ? error.message : 'Confira o projeto Harness-' + id.slice(0,12) + ' na Vertra.'
        db.run('UPDATE workers SET state=?,error=? WHERE id=?', error.refused ? 'refused' : 'review', reason, id)
        db.audit(actor, 'worker.error', uid)
      }
    })()
    inFlight.add(task)
    task.finally(() => inFlight.delete(task))
  }
  function nextRequest() {
    return db.get(`SELECT u.id FROM users u LEFT JOIN workers w ON u.id=w.uid
      WHERE u.role='member' AND u.disabled=0 AND u.requested IS NOT NULL AND w.id IS NULL
      ORDER BY u.requested,u.rowid LIMIT 1`)
  }
  function schedule() {
    if (!auto) return
    if (config.autoPool) {
      while (pool.size && capacity()) {
        const entry = available()
        if (!entry) return
        const row = nextRequest()
        if (!row) return
        assign(row.id, entry)
        db.audit('system', 'worker.assigned', row.id)
      }
      return
    }
    if (inFlight.size || !unallocated()) return
    const row = nextRequest()
    if (row) provision(row.id, 'system')
  }
  db.run("UPDATE workers SET state='review',error='Confira a criação no painel.' WHERE state='building'")
  return { capacity, unallocated, standby, approve, reserved, manual, retire, rotate, schedule, provision, drain: () => Promise.allSettled([...inFlight]) }
}
