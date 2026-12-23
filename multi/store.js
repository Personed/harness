import { DatabaseSync } from 'node:sqlite'
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { digest, fail, isSecret, secret } from './common.js'

const derive = promisify(scrypt)
const kdf = { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 ** 2 }
export const ttl = 12 * 3600
export const sid = '__Host-harness-account'
export function normalize(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (!/^[a-z0-9.!#$%&'*+/=?^_{}|~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(email) || email.length > 254)
    fail(400, 'Informe um e-mail válido.')
  return email
}
function password(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 200 || !value.trim())
    fail(400, 'Use uma senha com 12 a 200 caracteres.')
  return value
}
async function hash(value, salt = randomBytes(16).toString('hex')) {
  const bytes = await derive(password(value), salt, 32, kdf)
  return salt + '.' + bytes.toString('hex')
}
const dummy = '0'.repeat(32) + '.' + '0'.repeat(64)
async function matches(value, encoded = dummy) {
  const derived = await hash(value, encoded.split('.')[0])
  return timingSafeEqual(Buffer.from(derived), Buffer.from(encoded))
}
export async function accounts(dir, env) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(join(dir, 'portal.sqlite'))
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    PRAGMA secure_delete = ON;
    PRAGMA busy_timeout = 3000;
    PRAGMA cache_size = -2048;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin','member')), disabled INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL, last_login INTEGER, requested INTEGER
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      hash TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS by_user ON sessions(uid);
    CREATE TABLE IF NOT EXISTS workers (
      id TEXT PRIMARY KEY, uid TEXT NOT NULL UNIQUE REFERENCES users(id),
      origin TEXT UNIQUE, keyhash TEXT UNIQUE NOT NULL, app TEXT UNIQUE,
      state TEXT NOT NULL, seen INTEGER, rss INTEGER, ram INTEGER NOT NULL, error TEXT
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS pinned BEFORE UPDATE OF uid ON workers
    BEGIN SELECT RAISE(ABORT, 'permanent assignment'); END;
    CREATE TABLE IF NOT EXISTS retired (
      origin TEXT PRIMARY KEY, uid TEXT NOT NULL REFERENCES users(id), retired_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK(id=1), signup INTEGER NOT NULL) STRICT;
    INSERT OR IGNORE INTO settings VALUES (1,1);
  `)
  const get = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  function audit(actor, action, target = null) {
    run('INSERT INTO events(at,actor,action,target) VALUES(?,?,?,?)', Date.now(), actor, action, target)
    run('DELETE FROM events WHERE seq <= (SELECT max(seq) FROM events) - 1000')
  }
  const regs = () => !!get('SELECT signup FROM settings').signup
  const user = id => get('SELECT id,email,role,disabled,created,last_login,requested FROM users WHERE id=?', id)
  const worker = id => get('SELECT * FROM workers WHERE uid=?', id)
  if (!get("SELECT 1 FROM users WHERE role='admin'")) {
    if (!env.MULTI_ADMIN_EMAIL || !env.MULTI_ADMIN_PASSWORD) {
      db.close()
      throw Error('Defina MULTI_ADMIN_EMAIL e MULTI_ADMIN_PASSWORD no primeiro início.')
    }
    const email = normalize(env.MULTI_ADMIN_EMAIL)
    const id = randomUUID()
    run("INSERT INTO users(id,email,password,role,created) VALUES(?,?,?,'admin',?)",
      id, email, await hash(env.MULTI_ADMIN_PASSWORD), Date.now())
    audit(id, 'admin.created', id)
  }
  function session(value, hashed = false) {
    if (!value || (!hashed && !isSecret(value))) return
    return get(`SELECT u.id,u.email,u.role,s.hash,s.expires FROM users u JOIN sessions s ON s.uid=u.id
      WHERE s.hash=? AND s.expires>? AND u.disabled=0`, hashed ? value : digest(value), Date.now())
  }
  function start(id) {
    const token = secret()
    run('DELETE FROM sessions WHERE expires<=?', Date.now())
    run('DELETE FROM sessions WHERE uid=? AND hash NOT IN (SELECT hash FROM sessions WHERE uid=? ORDER BY expires DESC LIMIT 4)', id, id)
    run('INSERT INTO sessions VALUES(?,?,?)', digest(token), id, Date.now() + ttl * 1000)
    run('UPDATE users SET last_login=? WHERE id=?', Date.now(), id)
    return token
  }
  const revoke = uid => run('DELETE FROM sessions WHERE uid=?', uid)
  // Serialize the memory-hard step. Refuse excess work rather than queuing an unbounded number of passwords.
  let tail = Promise.resolve(), pending = 0
  function serialize(task) {
    if (pending >= 6) fail(429, 'Aguarde um instante e tente novamente.')
    pending++
    const result = tail.then(task).finally(() => { pending-- })
    tail = result.catch(() => {})
    return result
  }
  function authenticate(fields, register, maxUsers) {
    const email = normalize(fields.email)
    return serialize(async () => {
      if (register) {
        if (!regs()) fail(403, 'Novos cadastros estão pausados.')
        const encoded = await hash(fields.password)
        if (!regs() || get('SELECT count(*) AS n FROM users').n >= maxUsers + 1)
          fail(409, 'Cadastros indisponíveis no momento.')
        const uid = randomUUID()
        const { changes } = run("INSERT OR IGNORE INTO users(id,email,password,role,created) VALUES(?,?,?,'member',?)",
          uid, email, encoded, Date.now())
        if (!changes) fail(409, 'Não foi possível cadastrar. Se já tem conta, entre.')
        audit(uid, 'member.created', uid)
        return start(uid)
      }
      const row = get('SELECT id,password FROM users WHERE email=?', email)
      if (!await matches(fields.password, row?.password) || !row || user(row.id).disabled)
        fail(401, 'Confira os dados de acesso ou fale com a administração.')
      return start(row.id)
    })
  }
  function changePassword(me, fields) {
    return serialize(async () => {
      const current = get('SELECT password FROM users WHERE id=?', me.id)
      if (!await matches(fields.current, current.password)) fail(403, 'A senha atual não confere.')
      const encoded = await hash(fields.password)
      if (!session(me.hash, true)) fail(401)
      run('UPDATE users SET password=? WHERE id=?', encoded, me.id)
      revoke(me.id)
      audit(me.id, 'password.changed', me.id)
      return start(me.id)
    })
  }
  return { get, all, run, audit, regs, user, worker, session, authenticate, changePassword, revoke,
    async close() { await tail; db.close() } }
}

export function limiter() {
  const buckets = new Map()
  return (name, max, ms) => {
    const now = Date.now()
    let item = buckets.get(name)
    if (!item || item.until <= now) {
      if (buckets.size > 4000) {
        for (const [key, bucket] of buckets) if (bucket.until <= now) buckets.delete(key)
        if (buckets.size > 4000) fail(429, 'Aguarde um minuto.')
      }
      item = { count: 0, until: now + ms }
      buckets.set(name, item)
    }
    if (++item.count > max) fail(429, 'Muitas tentativas. Aguarde antes de tentar de novo.')
  }
}
