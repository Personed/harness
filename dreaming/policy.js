/** Storage and request contracts shared by manual and scheduled work. */
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

export const dayMs = 86_400_000
export const maxMemories = 180
export const key = z.string().min(1).max(256).regex(/^[^\x00-\x1f]+$/)
const count = z.number().int().nonnegative()
const timestamp = count.max(8640000000000000)
const model = z.object({ provider: key, model: key }).strict()
const route = model.extend({
  // Operator-supplied blended USD per million tokens. Unknown is not free.
  rate: z.number().finite().nonnegative().max(100000).nullable(),
})
export const config = z.object({
  enabled: z.boolean(),
  recall: z.boolean(),
  receiveShared: z.boolean().optional(),
  mode: z.enum(['auto', 'manual', 'economy']),
  routes: z.array(route).max(6),
  schedule: z.boolean(),
  hour: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  zone: z.string().max(72).refine(zone => {
    try { new Intl.DateTimeFormat('en', { timeZone: zone }); return true }
    catch { return false }
  }),
  idle: count.min(1).max(1440),
  limit: count.min(4000).max(1000000),
  retention: count.min(1).max(365),
}).strict().refine(c => {
  if (new Set(c.routes.map(routeId)).size !== c.routes.length) return false
  if (!c.enabled) return true
  if (c.routes.length === 0 || (c.mode === 'manual' && c.routes.length !== 1)) return false
  return c.mode !== 'economy' || c.routes.every(r => r.rate !== null)
})

export function routeId({ provider, model }) {
  return JSON.stringify([provider, model])
}

export function fresh() {
  return {
    version: 0,
    config: {
      enabled: false, recall: false, mode: 'auto', routes: [],
      schedule: false, hour: '03:00', zone: 'America/Sao_Paulo',
      idle: 30, limit: 50000, retention: 30,
    },
    memories: [], journal: [], cursors: {}, lastScheduled: '', day: '', spent: 0, privateIds: [],
  }
}

export const kind = z.enum(['decision', 'preference', 'lesson', 'correction', 'skill'])
const source = z.object({ session: key, seq: count, at: timestamp })
const memory = z.object({
  id: z.uuid(), text: z.string().min(1).max(400), topic: z.string().max(80),
  kind, state: z.enum(['pending', 'approved', 'archived']),
  sources: z.array(source).max(5), at: timestamp, updated: timestamp,
  conflict: z.uuid().optional(),
  shared: z.boolean().optional(),
})
const attempt = model.extend({
  status: key, tokens: count, estimated: z.boolean(), cost: z.number().nonnegative().nullable(),
})
const run = z.object({
  id: z.uuid(), time: timestamp, scheduled: z.boolean(), status: key,
  count, added: count, merged: count, conflicts: count,
  attempts: z.array(attempt).max(6), sources: z.array(source).max(32),
})
export const storage = defineDomain({
  name: 'dreaming', version: 1, layout: 'per-record',
  tables: {
    projects: domainTable(z.object({
      version: count, config, memories: z.array(memory).max(maxMemories),
      journal: z.array(run).max(50), cursors: z.record(key, count),
      next: z.string().optional(), day: z.string(), spent: count, lastScheduled: z.string(),
      privateIds: z.array(key).optional(),
    })),
  },
})

export const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }).strict(),
  z.object({ action: z.literal('read'), workspace: key }).strict(),
  z.object({ action: z.literal('cancel'), workspace: key }).strict(),
  z.object({ action: z.literal('private'), workspace: key, version: count, session: key }).strict(),
  z.object({ action: z.literal('semantic'), workspace: key, version: count, query: z.string().trim().min(2).max(300) }).strict(),
  z.object({ action: z.literal('run'), workspace: key, version: count }).strict(),
  z.object({ action: z.literal('save'), workspace: key, version: count, config }).strict(),
  z.object({
    action: z.literal('memory'), workspace: key, version: count, id: z.uuid(),
    op: z.enum(['edit', 'approve', 'archive', 'restore', 'delete', 'share', 'unshare']),
    text: z.string().trim().min(1).max(400).optional(),
  }).strict(),
])

export function clock(at, zone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(at)
  const { year, month, day, hour, minute } = Object.fromEntries(parts.map(p => [p.type, p.value]))
  return { date: year + '-' + month + '-' + day, time: hour + ':' + minute }
}

/** Only unapproved material and the run diary expire with the source window. */
export function prune(state, now) {
  const cutoff = now - state.config.retention * dayMs
  state.memories = state.memories.filter(m => m.state === 'approved' || m.updated >= cutoff)
  state.journal = state.journal.filter(r => r.time >= cutoff).slice(0, 50)
  return state
}

export function fail(code) {
  throw new DreamError(code)
}

export class DreamError extends Error {}
