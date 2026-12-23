/** Deterministic Host contracts with no credentials or external model calls. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Engine } from '../dreaming/engine.js'
import { action, dayMs, fresh, storage } from '../dreaming/policy.js'
import { parseAnswer, recall } from '../dreaming/memory.js'
import { catalog, ordered } from '../dreaming/router.js'
import { embeddingConfig, similarity } from '../dreaming/semantic.js'

const fast = { provider: 'nvidia', model: 'small', rate: 0.2 }
const deep = { provider: 'subq', model: 'savant', rate: 1.5 }
const preference = {
  topic: 'Testing', kind: 'preference', text: 'Use pnpm for tests.', evidence: [1],
}

function fixture(overrides = {}) {
  let now = Date.parse('2026-12-20T02:45:00Z')
  const project = { id: 'project', title: 'Test', sessionIds: ['session'], path: '/project' }
  const logs = new Map()
  const calls = []
  const records = new Map()
  const table = {
    get: id => records.get(id), entries: () => records.entries(),
    async put(id, row) { records.set(id, storage.tables.projects.valueSchema.parse(row)) },
  }
  const session = { id: 'session', cwd: project.path }
  const log = { session, inheritedEventCount: 0, events: [] }
  logs.set(session.id, log)
  const add = (type, data, time = now) => log.events.push({ type, data, time, seq: log.events.length })
  const say = (text, actor = 'user', time = now) => add('user/message',
    { source: { kind: actor }, content: [{ type: 'text', text }] }, time)
  const end = () => add('turn/end', { reason: { kind: 'completed' } })
  const turn = (text = 'I prefer pnpm for my project tests.') => { say(text); end() }
  const responses = []
  const ctx = {
    workspaceRegistry: {
      get: id => id === project.id ? project : undefined, list: () => [project], archivedSessionIds: [],
    },
    agents: { get: () => undefined }, workingDirectory: { get: () => project.path, host: () => null },
    sessionQuery: { readSession: async id => logs.get(id) },
    llm: {
      listProviders: () => [fast, deep].map(r => ({ id: r.provider, name: r.provider })),
      listConfigurableProviders: () => [fast, deep].map(r => ({ provider: r.provider, declared: false })),
      listModels: async id => [fast, deep].filter(r => r.provider === id).map(r => ({ id: r.model })),
      async prepareCall(config) {
        return {
          config,
          async *stream(req) {
            calls.push(req)
            const answer = responses.shift() ?? { items: [preference] }
            if (typeof answer === 'function') { await answer(req); return }
            if (answer.failure) {
              yield { type: 'finish', reason: { kind: 'error', failure: { code: answer.failure } } }
              return
            }
            yield { type: 'block-end', block: { type: 'text', text: JSON.stringify(answer) } }
            yield { type: 'usage', usage: { inputTokens: 80, outputTokens: 10, cacheReadTokens: 10 } }
            yield { type: 'finish', reason: { kind: 'stop' } }
          },
        }
      },
    },
  }
  const state = fresh()
  Object.assign(state.config, { enabled: true, routes: [fast, deep], recall: true, zone: 'UTC' }, overrides)
  records.set(project.id, state)
  const engine = new Engine(ctx, table, () => now)
  const send = (op, props = {}) => engine.request(action.parse({
    action: op, workspace: project.id, version: records.get(project.id).version, ...props,
  }))
  const context = (modelSelection = fast) => recall(ctx, table, {
    agent: { session: { id: 'session', header: session, seq: log.events.length, eventAt: i => log.events[i] } },
    modelSelection,
  })
  return { calls, responses, project, table, records, log, say, turn, end, add, ctx, engine, send, context,
    read: () => records.get(project.id), advance: ms => { now += ms }, now: () => now }
}

test('off by default, strict settings, authenticated workspace and no stale writes', async () => {
  const f = fixture({ enabled: false, routes: [] })
  assert.equal(fresh().config.enabled, false)
  await assert.rejects(f.send('run'), /disabled/)
  await assert.rejects(f.send('run', { workspace: 'other' }), /missing/)
  await assert.rejects(f.send('save', { config: { ...fresh().config, enabled: true, routes: [deep] }, version: 9 }), /stale/)
  assert.equal(f.calls.length, 0)
  for (const config of [
    { mode: 'manual', routes: [fast, deep] }, { routes: [deep, deep] },
    { mode: 'economy', routes: [{ ...deep, rate: null }] }, { routes: [] },
    { hour: '25:17' }, { zone: 'unknown' }, { limit: -5 },
  ]) {
    assert.equal(action.safeParse({ action: 'save', workspace: 'project', version: 0,
      config: { ...fresh().config, enabled: true, routes: [fast], ...config } }).success, false)
  }
})

test('bounded projection excludes inherited, private, machine and unfinished content', async () => {
  const f = fixture()
  f.turn('Inherited parent prompt.')
  f.log.inheritedEventCount = f.log.events.length
  f.add('workspace-root/change', { cwd: '/another-project' })
  f.say('Secret from another workspace')
  f.add('workspace-root/change', { cwd: '/project', host: { id: 'another' } })
  f.say('Secret from another host')
  f.add('workspace-root/change', { cwd: '/project' })
  f.say('A reminder from the agent', 'runtime-context')
  f.add('tool/result', { text: 'never send this' })
  f.say('SUBQ_API_KEY=redacted-fixture')
  f.say('past history', 'user', f.now() - 32 * dayMs)
  f.turn()
  f.say('The unfinished message')
  const result = await f.send('run')
  const [request] = f.calls
  assert.equal(request.tools, undefined)
  assert.equal(request.purpose, 'dreaming')
  assert.deepEqual(JSON.parse(request.messages[0].content[0].text), [[1, 'I prefer pnpm for my project tests.']])
  assert.equal(result.journal[0].count, 1)
  assert.equal(result.spent, 100)
  assert.equal(result.journal[0].attempts[0].cost, 0.00002)
  assert.equal(result.memories[0].state, 'pending')
  assert.equal(f.context(), '')
  assert.equal((await f.send('run')).journal[0].status, 'empty')
  assert.equal(f.calls.length, 1)
  f.end()
  await f.send('run')
  assert.equal(f.read().memories.length, 1)
  assert.equal(f.read().journal[0].merged, 1)
  assert.equal(f.read().memories[0].sources.length, 2)
})

test('review, recall, archive, restore and delete remain bound to approved models and workspace', async () => {
  const f = fixture()
  f.turn()
  const { memories: [m] } = await f.send('run')
  const memory = (op, extra) => f.send('memory', { id: m.id, op, ...extra })
  await memory('approve')
  assert.match(f.context(), /pnpm/)
  assert.equal(f.context({ provider: 'other', model: 'small' }), '')
  f.ctx.workspaceRegistry.archivedSessionIds = ['session']
  assert.equal(f.context(), '')
  f.ctx.workspaceRegistry.archivedSessionIds = []
  f.ctx.workingDirectory.get = () => '/somewhere/else'
  assert.equal(f.context(), '')
  f.ctx.workingDirectory.get = () => f.project.path
  await memory('edit', { text: 'Use npm for tests.' })
  assert.equal(f.context(), '')
  await memory('approve')
  assert.match(f.context(), /Use npm/)
  await memory('archive')
  await memory('restore')
  assert.equal(f.context(), '')
  await memory('delete')
  assert.equal(f.read().memories.length, 0)
  assert.equal(JSON.stringify(f.read()).includes('Use npm'), false)
})

test('cannot read hidden, mismatched, child or active sessions', async () => {
  const f = fixture()
  f.turn()
  f.ctx.workspaceRegistry.archivedSessionIds.push('session')
  await f.send('run')
  f.ctx.workspaceRegistry.archivedSessionIds = []
  f.log.session.cwd = '/other'
  await f.send('run')
  f.log.session.cwd = f.project.path
  f.log.session.origin = 'subagent'
  await f.send('run')
  delete f.log.session.origin
  f.ctx.agents.get = () => ({ status: 'running' })
  await f.send('run')
  assert.equal(f.calls.length, 0)
})

test('only installed routes, never hand-declared gateways, can be selected', async () => {
  const f = fixture()
  f.ctx.llm.listConfigurableProviders = () => [{ provider: fast.provider, declared: true }]
  assert.deepEqual((await catalog(f.ctx.llm)).available, [])
  f.turn()
  assert.equal((await f.send('run')).journal[0].status, 'unavailable')
  await assert.rejects(f.send('save', { config: f.read().config }), /unavailable/)
  assert.equal(f.calls.length, 0)
})

test('routing honors priority, long batches, price and manual mode', async () => {
  const f = fixture()
  const c = f.read().config
  assert.deepEqual(ordered(c, [deep, fast], 4000), [deep, fast])
  assert.deepEqual(ordered(c, [deep, fast], 100), [fast, deep])
  assert.deepEqual(ordered({ mode: 'economy', routes: [deep, fast] }, [deep, fast], 9000), [fast, deep])
  assert.deepEqual(ordered({ mode: 'manual', routes: [deep] }, [fast], 100), [])
  f.responses.push({ failure: 'RATE_LIMIT' })
  f.turn()
  const result = await f.send('run')
  assert.deepEqual(f.calls.map(call => call.provider), ['nvidia', 'subq'])
  assert.deepEqual(result.journal[0].attempts.map(a => a.status), ['RATE_LIMIT', 'success'])
  assert.equal(result.spent, result.journal[0].attempts[0].tokens + 100)
})

test('auth failures and invalid output never silently cross providers or consume messages', async () => {
  const f = fixture()
  f.turn()
  f.responses.push({ failure: 'AUTH' }, { items: [{ ...preference, evidence: [2] }] })
  assert.equal((await f.send('run')).journal[0].status, 'AUTH')
  assert.equal((await f.send('run')).journal[0].status, 'invalid-output')
  assert.equal(f.calls.length, 2)
  assert.equal(f.read().memories.length, 0)
  assert.equal((await f.send('run')).memories.length, 1)
  assert.throws(() => parseAnswer('{"items":[],"command":"execute"}', []))
  assert.throws(() => parseAnswer(JSON.stringify({ items: [{ ...preference, kind: 'skill' }] }), [{ source: {} }]))
})

test('conflicts never replace a reviewed fact until the new version is approved', async () => {
  const f = fixture()
  f.turn()
  const { memories: [first] } = await f.send('run')
  await f.send('memory', { op: 'approve', id: first.id })
  f.turn('New choice, use npm for tests.')
  f.responses.push({ items: [{ ...preference, text: 'Use npm for tests.' }] })
  const { memories: [second] } = await f.send('run')
  assert.equal(second.conflict, first.id)
  assert.match(f.context(), /pnpm/)
  await f.send('memory', { op: 'approve', id: second.id })
  assert.equal(f.read().memories[1].state, 'archived')
  assert.doesNotMatch(f.context(), /pnpm/)
})

test('reserve before dispatch, enforce budget across restarts, and resume the next UTC day', async () => {
  const f = fixture({ limit: 4000 })
  f.turn()
  f.responses.push({ failure: 'TRANSPORT' })
  assert.equal((await f.send('run')).journal[0].status, 'budget')
  assert.equal(f.calls.length, 1)
  const restart = new Engine(f.ctx, f.table, f.now)
  assert.ok(restart.view('project').spent > 0)
  assert.equal((await f.send('run')).journal[0].status, 'budget')
  assert.equal(f.calls.length, 1)
  f.advance(dayMs)
  assert.equal((await f.send('run')).journal[0].status, 'success')
  assert.equal(f.calls.length, 2)
})

test('scheduler waits for idle, runs once per civil date and cleans up expired suggestions', async () => {
  const f = fixture({ schedule: true, retention: 1 })
  f.turn()
  f.advance(16 * 60000)
  f.engine.touch(f.log.session, { type: 'turn/end' })
  f.advance(16 * 60000)
  await f.engine.tick()
  assert.equal(f.calls.length, 0)
  f.advance(15 * 60000)
  await f.engine.tick()
  assert.equal(f.calls.length, 1)
  assert.equal(f.read().journal[0].scheduled, true)
  f.turn()
  await new Engine(f.ctx, f.table, f.now).tick()
  await f.engine.tick()
  assert.equal(f.calls.length, 1)
  f.advance(dayMs + 1)
  await f.engine.tick()
  assert.equal(f.read().memories.length, 0)
  assert.equal(f.read().journal.length, 1)
})

test('a concurrent trigger is refused and shutdown cancels outstanding generation', async () => {
  const f = fixture()
  f.turn()
  const started = Promise.withResolvers()
  f.responses.push(async req => {
    started.resolve()
    await new Promise(resolve => req.signal.addEventListener('abort', resolve, { once: true }))
  })
  const active = f.send('run')
  await started.promise
  assert.equal(f.read().journal[0].status, 'running')
  assert.ok(f.read().spent > 0)
  await assert.rejects(f.send('run'), /busy/)
  await f.engine.stop()
  assert.equal((await active).journal[0].status, 'cancelled')
  assert.equal(f.read().memories.length, 0)
  assert.deepEqual(f.read().cursors, {})
})

test('small budgets still make progress in bounded batches and cursor advances only on success', async () => {
  const f = fixture({ limit: 4000 })
  for (let i = 0; i < 6; i++) f.turn(('Prefer pnpm for the tests of module ' + i + '. ').repeat(40))
  for (let i = 0; i < 2; i++) {
    const result = await f.send('run')
    assert.equal(result.journal[0].status, 'success')
    assert.equal(result.journal[0].count, 1)
  }
  assert.notEqual(f.calls[0].messages[0].content[0].text, f.calls[1].messages[0].content[0].text)
})

test('an approval is scoped to review only for skill ideas', async () => {
  const f = fixture()
  f.turn()
  f.turn('Use pnpm to test this second module too.')
  f.responses.push({ items: [{ ...preference, kind: 'skill', evidence: [1, 2] }] })
  const { memories: [suggestion] } = await f.send('run')
  await f.send('memory', { op: 'approve', id: suggestion.id })
  assert.equal(f.context(), '')
  assert.equal(f.read().memories[0].sources.length, 2)
})

test('a hard restart keeps a charged attempt but never displays a permanently running job', async () => {
  const f = fixture()
  f.turn()
  let snapshot
  f.responses.push(async () => { snapshot = structuredClone(f.read()) })
  await f.send('run')
  assert.equal(snapshot.journal[0].status, 'running')
  f.records.set('project', snapshot)
  const restart = new Engine(f.ctx, f.table, f.now)
  await restart.tick()
  assert.equal(f.read().journal[0].status, 'interrupted')
  assert.equal(f.read().spent, snapshot.spent)
  assert.equal(f.read().memories.length, 0)
})

test('a session archived while preparing the provider never reaches the model', async () => {
  const f = fixture()
  f.turn()
  const prepare = f.ctx.llm.prepareCall
  f.ctx.llm.prepareCall = async options => {
    f.ctx.workspaceRegistry.archivedSessionIds = ['session']
    return prepare(options)
  }
  const result = await f.send('run')
  assert.equal(result.journal[0].status, 'missing')
  assert.equal(f.calls.length, 0)
  assert.deepEqual(result.memories, [])
})

test('a private session loses derived memories, stops collection and receives no context after restart', async () => {
  const f = fixture()
  f.turn()
  const [{ id }] = (await f.send('run')).memories
  await f.send('memory', { id, op: 'approve' })
  assert.match(f.context(), /pnpm/)
  await assert.rejects(f.send('private', { session: 'outside' }), /missing/)
  const state = await f.send('private', { session: 'session' })
  assert.deepEqual(state.memories, [])
  assert.deepEqual(state.journal[0].sources, [])
  assert.equal(f.context(), '')
  f.turn('More testing preferences.')
  const engine = new Engine(f.ctx, f.table, f.now)
  const after = await engine.request({ action: 'run', workspace: 'project', version: state.version })
  assert.deepEqual(after.privateIds, ['session'])
  assert.equal(after.journal[0].status, 'empty')
  assert.equal(f.calls.length, 1)
  assert.equal(f.log.events.length, 4)
})

test('sharing requires approval, matching routes, destination consent and local precedence', async () => {
  const f = fixture()
  const source = { id: 'source', sessionIds: ['origin'] }
  f.ctx.workspaceRegistry.list = () => [source, f.project]
  f.turn()
  const [{ id }] = (await f.send('run')).memories
  await assert.rejects(f.send('memory', { op: 'share', id }), /invalid/)
  await f.send('memory', { op: 'approve', id })
  const shared = await f.send('memory', { op: 'share', id })
  shared.memories[0].sources[0].session = 'origin'
  shared.memories[0].text = 'Use the remote test preference.'
  shared.config.routes = [deep]
  f.records.set(source.id, shared)
  await f.send('memory', { op: 'edit', id, text: 'Use local tests.' })
  assert.equal(f.read().memories[0].shared, undefined)
  assert.equal(f.context(deep), '')
  await f.send('save', { config: { ...f.read().config, receiveShared: true } })
  assert.equal(f.context(fast), '')
  assert.match(f.context(deep), /remote test/)
  shared.privateIds = ['origin']
  assert.equal(f.context(deep), '')
  shared.privateIds = []
  await f.send('memory', { op: 'approve', id })
  assert.match(f.context(deep), /local tests/)
  assert.doesNotMatch(f.context(deep), /remote test/)
})

test('only an explicit HTTPS search sends reviewed local facts and maps unordered embeddings by index', async () => {
  const f = fixture()
  const env = { HARNESS_EMBEDDING_URL: 'http://example.invalid/v1/embeddings',
    HARNESS_EMBEDDING_MODEL: 'remote', HARNESS_EMBEDDING_KEY: 'example' }
  assert.equal(embeddingConfig(env), undefined)
  const config = embeddingConfig({ ...env, HARNESS_EMBEDDING_URL: 'https://example.invalid/v1/embeddings' })
  assert.equal(config.host, 'example.invalid')
  f.turn()
  const [{ id }] = (await f.send('run')).memories
  await f.send('memory', { op: 'approve', id })
  const state = f.read()
  const item = state.memories[0]
  state.memories.push({ ...item, id: 'other', text: 'Use screenshots.' },
    { ...item, text: 'pending', state: 'pending' }, { ...item, text: 'skill', kind: 'skill' },
    { ...item, text: 'gone', sources: [{ session: 'outside' }] })
  let count = 0
  const query = (text, data) => similarity(f.ctx, state, f.project, text, new AbortController().signal, config,
    async (url, init) => {
      count++
      assert.equal(url, config.url)
      assert.equal(init.redirect, 'error')
      assert.deepEqual(JSON.parse(init.body).input, ['testing', preference.text, 'Use screenshots.'])
      return Response.json({ data })
    })
  await assert.rejects(query('password=test'), /invalid/)
  assert.equal(count, 0)
  const hits = await query('testing', [[0,1],[0,2],[1,0]].map((embedding, index) => ({ index, embedding })).reverse())
  assert.deepEqual(hits, [{ id, score: 1 }, { id: 'other', score: 0 }])
  await assert.rejects(query('testing', []), /embeddings/)
  await assert.rejects(query('testing', [0,1,2].map(index => ({ index, embedding: [0,0] }))), /embeddings/)
  state.config.enabled = false
  await assert.rejects(query('testing'), /embeddings/)
  assert.equal(count, 3)
})
