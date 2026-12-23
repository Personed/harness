import { randomUUID } from 'node:crypto'
import { clock, DreamError, fail, fresh, maxMemories, prune, routeId } from './policy.js'
import { collect, exclude, merge, moderate, visible } from './memory.js'
import { embeddingConfig, similarity } from './semantic.js'
import { catalog, routeBatch } from './router.js'

const utcDay = at => new Date(at).toISOString().slice(0, 10)

/** One owner per running workspace, including saves, reservations and moderation. */
export class Engine {
  constructor(ctx, table, now = Date.now) {
    this.ctx = ctx
    this.table = table
    this.now = now
    this.started = now()
    this.activity = new Map()
    this.pending = new Map()
    this.stopped = false
  }

  touch(session, event) {
    if (event.type === 'turn/start' || event.type === 'turn/end' || event.type === 'user/message') {
      this.activity.set(session.id, this.now())
    }
  }

  snapshot(id) {
    const state = prune(structuredClone(this.table.get(id) ?? fresh()), this.now())
    const day = utcDay(this.now())
    if (state.day !== day) { state.day = day; state.spent = 0 }
    return state
  }

  view(id) {
    const { config, version, memories, journal, spent, privateIds = [] } = this.snapshot(id)
    const workspace = this.ctx.workspaceRegistry.get(id)
    const sessions = workspace ? visible(this.ctx, workspace) : []
    return { config, version, memories, journal, spent, privateIds, sessions,
      embeddings: embeddingConfig()?.host, busy: this.pending.has(id) }
  }

  async commit(id, state) {
    state.version++
    await this.table.put(id, structuredClone(state))
  }

  exclusive(id, work) {
    if (this.stopped || this.pending.has(id)) fail('busy')
    const controller = new AbortController()
    const done = Promise.resolve().then(() => work(controller.signal)).finally(() => this.pending.delete(id))
    this.pending.set(id, { controller, done })
    return done
  }

  async stop() {
    this.stopped = true
    const jobs = [...this.pending.values()]
    for (const job of jobs) job.controller.abort()
    await Promise.allSettled(jobs.map(job => job.done))
  }

  async request(body) {
    const registry = this.ctx.workspaceRegistry
    if (body.action === 'list') {
      const workspaces = registry.list().map(({ id, title }) => ({ id, title }))
      return { workspaces, ...await catalog(this.ctx.llm) }
    }
    const id = body.workspace
    const ws = registry.get(id)
    if (!ws) fail('missing')
    if (body.action === 'semantic') {
      return this.exclusive(id, async signal => {
        const state = this.snapshot(id)
        if (body.version !== state.version) fail('stale')
        return { matches: await similarity(this.ctx, state, ws, body.query, signal) }
      })
    }
    if (body.action === 'cancel') {
      const job = this.pending.get(id)
      if (job) { job.controller.abort(); await job.done }
    } else if (body.action !== 'read') {
      await this.exclusive(id, async signal => {
        const state = this.snapshot(id)
        if (body.version !== state.version) fail('stale')
        switch (body.action) {
          case 'save': {
            if (body.config.enabled) {
              const { available } = await catalog(this.ctx.llm, body.config.routes)
              const allowed = new Set(available.map(routeId))
              if (body.config.routes.some(r => !allowed.has(routeId(r)))) fail('unavailable')
            }
            state.config = body.config
            prune(state, this.now())
            break
          }
          case 'private':
            exclude(state, ws, body.session)
            break
          case 'memory':
            moderate(state, body, this.now())
            break
          case 'run':
            if (!state.config.enabled) fail('disabled')
            return this.run(ws, state, signal, false)
          default: fail('invalid')
        }
        signal.throwIfAborted()
        await this.commit(id, state)
      })
    }
    return this.view(id)
  }

  async run(ws, state, signal, scheduled) {
    const now = this.now()
    const entry = {
      id: randomUUID(), time: now, scheduled, status: 'running',
      count: 0, added: 0, merged: 0, conflicts: 0, sources: [], attempts: [],
    }
    state.journal.unshift(entry)
    state.journal.length = Math.min(state.journal.length, 50)
    if (scheduled) state.lastScheduled = clock(now, state.config.zone).date
    const commit = () => this.commit(ws.id, state)
    const validate = () => {
      signal.throwIfAborted()
      const current = this.ctx.workspaceRegistry.get(ws.id)
      if (!current || current.path !== ws.path) fail('missing')
      const members = new Set(visible(this.ctx, current, state))
      if (entry.sources.some(s => !members.has(s.session))) fail('missing')
      if (scheduled && !this.idle(ws, state.config)) fail('deferred')
    }
    try {
      if (state.memories.length >= maxMemories) fail('full')
      const batch = await collect(this.ctx, ws, state, now, signal)
      entry.count = batch.items.length
      entry.sources = batch.items.map(i => i.source)
      validate()
      if (entry.count) {
        const candidates = await routeBatch({ llm: this.ctx.llm, state, run: entry, batch, signal, commit, validate })
        validate()
        const staged = { memories: structuredClone(state.memories) }
        merge(staged, candidates, entry, now)
        state.memories = staged.memories
        entry.status = 'success'
      } else entry.status = 'empty'
      // Never consume a prompt when a request failed, timed out or was cancelled.
      state.cursors = batch.cursors
      state.next = batch.next
    } catch (error) {
      entry.added = entry.merged = entry.conflicts = 0
      entry.status = error instanceof DreamError ? error.message : 'failed'
      if (signal.aborted) entry.status = 'cancelled'
      if (entry.attempts.at(-1)?.status === 'running') entry.attempts.at(-1).status = entry.status
    }
    await commit()
  }

  idle(ws, config) {
    const threshold = this.now() - config.idle * 60000
    return this.started <= threshold && ws.sessionIds.every(id =>
      (this.activity.get(id) ?? 0) <= threshold && this.ctx.agents.get(id)?.status !== 'running')
  }

  /** A delayed tick may catch up once that civil day. Repeated DST hours never run twice. */
  async tick() {
    for (const [id, stored] of this.table.entries()) {
      if (this.stopped || this.pending.has(id)) continue
      const ws = this.ctx.workspaceRegistry.get(id)
      if (!ws) continue
      const { config } = stored
      const local = clock(this.now(), config.zone)
      const due = config.enabled && config.schedule && stored.lastScheduled < local.date &&
        local.time >= config.hour && this.idle(ws, config)
      const interrupted = stored.journal[0]?.status === 'running'
      const state = this.snapshot(id)
      const expired = stored.memories.length !== state.memories.length || stored.journal.length !== state.journal.length
      if (!due && !interrupted && !expired) continue
      await this.exclusive(id, async signal => {
        if (interrupted && state.journal[0]?.status === 'running') {
          state.journal[0].status = 'interrupted'
          const last = state.journal[0].attempts.at(-1)
          if (last?.status === 'running') last.status = 'interrupted'
        }
        if (due) await this.run(ws, state, signal, true)
        else await this.commit(id, state)
      })
    }
    const cutoff = this.now() - 86400000
    for (const [id, at] of this.activity) if (at < cutoff) this.activity.delete(id)
  }
}
