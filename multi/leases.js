import { fail, secret } from './common.js'

// One queue for the entire deployment. A place belongs to a login, never to a
// browser-supplied account or path. Persistent data is independent of the queue.
export function leases(db, config, now = Date.now) {
  const active = new Map(), queue = new Map()
  const current = entry => db.session(entry.hash, true)?.id === entry.uid
  function stop(uid, actor = uid) {
    queue.delete(uid)
    const entry = active.get(uid)
    if (!entry || entry.stopping) return entry?.stopping
    entry.controller.abort()
    for (const socket of entry.sockets) socket.destroy()
    db.audit(actor, 'environment.stop', uid)
    if (!entry.engine) {
      active.delete(uid)
      return
    }
    // Keep charging a slot while the previous process is shutting down.
    entry.stopping = entry.engine.stop().then(() => active.delete(uid))
    return entry.stopping
  }
  function sweep() {
    const t = now()
    for (const [uid, item] of queue)
      if (t - item.last > 45000 || !current(item)) queue.delete(uid)
    for (const [uid, entry] of active)
      if (entry.until <= t || (entry.sockets.size === 0 && t - entry.last >= config.idle) || !current(entry)) stop(uid)
  }
  function state(uid) {
    const entry = active.get(uid)
    const position = [...queue.keys()].indexOf(uid) + 1
    if (entry?.stopping) return { state: 'closing' }
    return { active: !!entry, until: entry?.until, position, state: entry ? 'active' : position ? 'queued' : 'ready' }
  }
  function open(me) {
    sweep()
    const uid = me.id
    let entry = active.get(uid)
    const previous = entry ?? queue.get(uid)
    if (previous && previous.hash !== me.hash) fail(409, 'Já há uma sessão em outro dispositivo. Encerre-a para continuar aqui.')
    if (entry?.stopping) fail(409, 'O ambiente está encerrando. Aguarde alguns segundos.')
    const t = now()
    if (!entry) {
      queue.set(uid, { hash: me.hash, uid, last: t })
      if (state(uid).position > config.limit - active.size) return state(uid)
      queue.delete(uid)
      entry = { uid, hash: me.hash, path: '/_app/' + secret() + '/', until: Math.min(me.expires, t + config.duration),
        controller: new AbortController(), sockets: new Set() }
      active.set(uid, entry)
      db.audit(uid, 'environment.start', uid)
    }
    entry.last = t
    return { path: entry.path, until: entry.until }
  }
  function requireLease(me, path, touch = true) {
    const entry = active.get(me?.id)
    const t = now()
    if (!entry || entry.stopping || entry.hash !== me.hash || !path.startsWith(entry.path) ||
        t >= entry.until || (entry.sockets.size === 0 && t - entry.last >= config.idle) || !current(entry))
      fail(403, 'Sessão encerrada. Volte ao portal.')
    if (touch) entry.last = t
    return entry
  }
  return { state, open, stop, sweep, requireLease, count: () => active.size, waiting: () => queue.size,
    close: () => Promise.all([...active.keys()].map(uid => stop(uid))) }
}
