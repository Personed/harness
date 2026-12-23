import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { configure } from '../multi/single.js'
import { admin, people, site } from './multi-fixture.js'
import { fixture } from './single-fixture.js'

test('a fila segue a ordem de chegada e libera vagas sem criar aplicações', async t => {
  let now = Date.now()
  const f = await fixture(t, { MULTI_CONCURRENCY:'1', MULTI_IDLE_MINUTES:'1' }, { now: () => now })
  assert.equal(configure(site, {}).limit, 2)
  assert.equal(configure(site, { MULTI_BUDGET_MB:'1024' }).limit, 1)
  assert.throws(() => configure(site, { MULTI_CONCURRENCY:'3' }))
  assert.equal((await f.req('/healthz')).status, 200)
  assert.equal((await f.req('/internal/worker', {})).status, 404)
  const { cookie: a } = await f.register(0)
  const { cookie: b } = await f.register(1)
  const { cookie: c } = await f.api('login', admin)
  const open = async cookie => (await f.api('open', {}, cookie)).json
  const space = await open(a)
  assert.equal((await open(a)).path, space.path)
  assert.equal((await open(b)).position, 1)
  assert.equal((await open(c)).position, 2)
  assert.equal((await f.api('admin', { action:'create' }, c)).status, 404)
  assert.equal((await f.api('admin', { action:'stop' }, b)).status, 403)
  await f.api('stop', {}, a)
  assert.equal((await open(c)).position, 2)
  const next = await open(b)
  assert.ok(next.path && next.path !== space.path)
  assert.equal((await f.req(space.path, null, a)).status, 403)
  now += 40000
  assert.equal((await open(c)).position, 1)
  now += 21000
  assert.ok((await open(c)).path)
  assert.equal((await f.req(next.path, null, b)).status, 403)
  assert.equal((await open(b)).position, 1)
  now += 46000
  assert.equal((await f.api('state', null, c)).json.admin.stats.waiting, 0)
})

test('o portal preserva contas, cadastros e dados mesmo com reservas antigas e reinício', async t => {
  const f = await fixture(t)
  const { cookie: a, id } = await f.register(0)
  const { cookie: b } = await f.register(1)
  const { cookie: operator } = await f.api('login', admin)
  const prev = new DatabaseSync(join(f.dir,'portal','portal.sqlite'))
  prev.prepare("INSERT INTO workers(id,uid,origin,keyhash,app,state,ram) VALUES('old',?,'https://old.invalid','unused','old','offline',512)").run(id)
  prev.close()
  await f.api('admin', { action:'registration', enabled:false }, operator)
  const path = (await f.api('open', {}, a)).json.path
  const other = (await f.api('open', {}, b)).json.path
  const doc = { name:'projeto.txt', content:'conta A', revision:0 }
  assert.equal((await f.req(path + 'save', doc, a)).status, 200)
  assert.equal((await f.req(path + 'save', doc, a)).status, 409)
  assert.equal((await f.req(path + 'save', { ...doc, name:'../portal.sqlite' }, a)).status, 400)
  assert.equal((await f.req(path + 'state', null, b)).status, 403)
  assert.equal((await f.req(other + 'file', { ...doc, uid:id }, b)).status, 404)
  assert.equal((await f.req(other + 'save', { ...doc, uid:id, content:'conta B' }, b)).status, 200)
  assert.equal((await f.req(path + 'file', doc, a, { origin:'https://other.invalid' })).status, 403)
  await f.restart()
  assert.equal((await f.req(path, null, a)).status, 403)
  const state = (await f.api('state', null, a)).json
  assert.equal(state.me.id, id)
  assert.equal(state.registration, false)
  assert.equal(state.runtime.state, 'ready')
  const updated = (await f.api('open', {}, a)).json.path
  assert.equal((await f.req(updated + 'file', doc, a)).json.content, 'conta A')
  const second = (await f.api('login', people[0])).cookie
  assert.equal((await f.req(updated, null, second)).status, 403)
  assert.equal((await f.api('open', {}, second)).status, 409)
  await f.api('password', { current:people[0].password, password:'nova-senha-de-teste' }, second)
  assert.equal((await f.req(updated, null, a)).status, 403)
  assert.equal((await f.api('open', {}, a)).status, 401)
})

test('chat limitado a provedores fixos, anexos explícitos e histórico da conta', async t => {
  const calls = []
  const send = async (url, init) => {
    calls.push({ url, init, ...JSON.parse(init.body) })
    return Response.json({ choices:[{ message:{ content:'resposta <script>' } }] })
  }
  const f = await fixture(t, {}, { send })
  const { cookie: a } = await f.register(0)
  const { cookie: b } = await f.register(1)
  const p = (await f.api('open', {}, a)).json.path
  const q = (await f.api('open', {}, b)).json.path
  const message = { provider:'subq', model:'subq-savant-latest', key:'teste-dummy', prompt:'Ajude' }
  await f.req(p + 'save', { name:'texto.md', content:'particular', revision:0 }, a)
  assert.equal((await f.req(p + 'chat', { ...message, provider:'https://test.invalid' }, a)).status, 400)
  const first = await f.req(p + 'chat', message, a)
  assert.equal(first.status, 200)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://api.subq.ai/v1/chat/completions')
  assert.equal(calls[0].init.redirect, 'error')
  assert.equal(calls[0].init.headers.authorization, 'Bearer teste-dummy')
  assert.equal(calls[0].messages[0].content, 'Ajude')
  assert.ok(!first.text.includes(message.key))
  assert.deepEqual((await f.req(q + 'state', null, b)).json.turns, [])
  assert.equal((await f.req(q + 'chat', { ...message, attachment:'texto.md', revision:1 }, b)).status, 409)
  await f.req(p + 'chat', { ...message, attachment:'texto.md', revision:1 }, a)
  assert.match(calls[1].messages.at(-1).content, /particular/)
  await f.req(p + 'chat', { ...message, provider:'nvidia', model:'outro' }, a)
  assert.equal(calls[2].messages.length, 1)
  assert.match(calls[2].url, /^https:\/\/integrate.api.nvidia.com\//)
  await f.api('logout', {}, a)
  assert.equal((await f.req(p + 'state', null, a)).status, 403)
})

test('sem isolamento o cadastro e o portal continuam disponíveis e nenhum terminal é iniciado', async t => {
  const fallback = await fixture(t, { MULTI_ENGINE:'auto' }, { probe:() => false })
  assert.equal(fallback.engine, 'web')
  const a = await fallback.register(0)
  const { path } = (await fallback.api('open', {}, a.cookie)).json
  assert.match((await fallback.req(path, null, a.cookie)).text, /Harness Web/)
  const strict = await fixture(t, { MULTI_ENGINE:'native' }, { probe:() => false })
  assert.equal(strict.engine, 'unavailable')
  const b = await strict.register(1)
  assert.equal((await strict.api('open', {}, b.cookie)).status, 503)
  assert.equal((await strict.req('/healthz')).status, 200)
  assert.equal((await strict.api('state', null, b.cookie)).json.runtime.active, false)
})

test('revogar o acesso interrompe um pedido remoto antes da gravação', async t => {
  const { promise, resolve } = Promise.withResolvers()
  const f = await fixture(t, {}, { send:async (_, { signal }) => {
    resolve()
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('cancelled'))))
  } })
  const a = await f.register(0)
  const { path } = (await f.api('open', {}, a.cookie)).json
  const pending = f.req(path + 'chat', { prompt:'teste', provider:'subq', model:'test', key:'fake' }, a.cookie)
  await promise
  await f.api('logout', {}, a.cookie)
  assert.equal((await pending).status, 502)
  const { cookie } = await f.api('login', people[0])
  const reopened = (await f.api('open', {}, cookie)).json.path
  assert.deepEqual((await f.req(reopened + 'state', null, cookie)).json.turns, [])
})
