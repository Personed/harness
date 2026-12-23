import { digest, fail, isSecret, secret } from './common.js'

// Admission is tied to one live account session and one permanently assigned worker.
// Leases, waiting requests and single-use exchanges deliberately expire on restart.
export function broker(db, config) {
  const queue = new Map(), grants = new Map(), tickets = new Map()
  const { idle, duration, limit } = config
  const online = w => w?.state === 'ready' && Date.now() - w.seen < 35000
  function stop(uid, caller) {
    queue.delete(uid)
    if (grants.delete(uid)) db.audit(caller, 'environment.stop', uid)
    for (const [key, t] of tickets) if (t.uid === uid) tickets.delete(key)
  }
  function sweep() {
    const now = Date.now()
    for (const [id, item] of tickets) if (item.until <= now) tickets.delete(id)
    for (const [uid, item] of queue) {
      if (item.until <= now || !db.session(item.session, true) || !online(db.worker(uid))) queue.delete(uid)
    }
    for (const [uid, grant] of grants) {
      if (grant.until <= now || grant.last + idle <= now || !db.session(grant.session, true) ||
        !online(db.worker(uid))) stop(uid, 'system')
    }
  }
  function state(uid) {
    const w = db.worker(uid), g = grants.get(uid)
    return { state: online(w) ? 'ready' : w?.state === 'ready' ? 'offline' : w?.state ||
      (db.user(uid).requested ? 'requested' : 'new'), active: !!g, until: g?.until,
      position: [...queue.keys()].indexOf(uid) + 1 }
  }
  function open(me) {
    sweep()
    const uid = me.id, w = db.worker(uid), now = Date.now()
    if (!online(w)) return state(uid)
    let grant = grants.get(uid)
    if (grant && grant.session !== me.hash) fail(409, 'Encerre o ambiente aberto na outra sessão para continuar.')
    if (!grant) {
      queue.set(uid, { session: me.hash, until: now + 45000 })
      if (grants.size >= limit || queue.keys().next().value !== uid) return state(uid)
      queue.delete(uid)
      grant = { session: me.hash, key: secret(), until: Math.min(now + duration, me.expires), last: now }
      grants.set(uid, grant)
      db.audit(uid, 'environment.start', uid)
    }
    for (const [k, t] of tickets) if (t.uid === uid) tickets.delete(k)
    const raw = secret()
    tickets.set(digest(raw), { uid, worker: w.id, until: now + 30000 })
    return { ticket: raw, origin: w.origin, ...state(uid) }
  }
  function verifyWorker(key, input) {
    if (!isSecret(key) || (input.checking ?? false) !== config.checking) fail(403)
    const hash = digest(key)
    const standby = config.pool.get(hash)
    if (standby) {
      const { id, origin } = standby
      if (input.action === 'standby' && input.id === id && input.origin === origin) standby.seen = Date.now()
      else if (input.action !== 'identify') fail(403)
      return { id, origin, waiting: true }
    }
    const w = db.get('SELECT * FROM workers WHERE keyhash=?', hash)
    if (!w || !w.origin) fail(403)
    const { uid, id, origin } = w
    const active = !db.user(uid).disabled
    if (input.action === 'identify') return { uid, id, origin }
    if (input.origin !== origin || input.id !== id) fail(403)
    if (input.action === 'heartbeat') {
      const rss = Number.isInteger(input.rss) && input.rss >= 0 && input.rss < 100000 ? input.rss : null
      db.run("UPDATE workers SET seen=?, state='ready',rss=?,error=NULL WHERE id=?", Date.now(), rss, id)
      return { uid, id, origin, active, ram: w.ram, remoteLogin: config.remoteLogin }
    }
    if (!active) fail(403)
    sweep()
    const g = grants.get(uid)
    if (!g) fail(403)
    if (input.action === 'redeem' && isSecret(input.ticket)) {
      const hash = digest(input.ticket), ticket = tickets.get(hash)
      if (ticket?.worker !== id || ticket.uid !== uid) fail(403)
      tickets.delete(hash)
      g.last = Date.now()
      return { uid, grant: g.key, until: g.until }
    }
    if (input.action !== 'check' || input.grant !== g.key) fail(403)
    if (input.busy) g.last = Date.now()
    return { uid, until: g.until }
  }
  return { state, stop, sweep, open, verifyWorker, count: () => grants.size, waiting: () => queue.size }
}
