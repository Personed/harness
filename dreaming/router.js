/** One-shot, tool-free calls through the Host's existing provider adapters. */
import { DreamError, fail, routeId } from './policy.js'
import { instruction, parseAnswer, prompt } from './memory.js'

const outputLimit = 1600
const transient = new Set(['RATE_LIMIT', 'SERVER', 'TRANSPORT', 'TIMEOUT', 'NO_ADAPTER', 'EMPTY_RESPONSE'])
const disclosed = new Set([...transient, 'AUTH', 'MISSING_CREDENTIAL', 'CONTEXT_WINDOW_EXCEEDED', 'MODEL_NOT_FOUND'])

/** Discovery never grants permission. Only explicit provider and model pairs can receive data. */
export async function catalog(llm, approved) {
  const available = []
  const missing = []
  // Hand-declared gateways, including local model servers, are outside this feature.
  const installed = new Set(llm.listConfigurableProviders().filter(p => !p.declared).map(p => p.provider))
  await Promise.all(llm.listProviders().map(async ({ id, name }) => {
    if (!installed.has(id) || (approved && !approved.some(r => r.provider === id))) return
    let timer
    try {
      const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(Error()), 7000) })
      const models = await Promise.race([llm.listModels(id), timeout])
      for (const item of models) {
        if (!item.inputModalities || item.inputModalities.includes('text')) {
          available.push({ provider: id, model: item.id, name: name + ' · ' + (item.name || item.id) })
        }
      }
    } catch { missing.push(id) }
    finally { clearTimeout(timer) }
  }))
  available.sort((a, b) => a.name.localeCompare(b.name))
  return { available, missing }
}

export function ordered(config, available, bytes) {
  const active = new Set(available.map(routeId))
  const routes = config.routes.filter(r => active.has(routeId(r)))
  if (config.mode === 'manual') return routes.slice(0, 1)
  if (config.mode === 'economy') return routes.sort((a, b) => a.rate - b.rate)
  // Prefer the first selected route for small batches and the second for long context.
  const preferred = config.routes[Number(bytes >= 4000)]
  if (preferred && routes.includes(preferred)) return [preferred, ...routes.filter(r => r !== preferred)]
  return routes
}

function reported(usage) {
  if (!usage) return
  const total = usage.totalTokens ??
    usage.inputTokens + usage.outputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
  if (Number.isSafeInteger(total) && total > 0) return total
}

async function generate(llm, route, input, signal, attempt, validate) {
  const { provider, model } = route
  const call = await llm.prepareCall({ provider, model, maxTokens: outputLimit }, signal)
  signal.throwIfAborted()
  validate()
  const request = {
    ...call.config, signal, system: instruction, purpose: 'dreaming',
    messages: [{ role: 'user', content: [{ type: 'text', text: input }] }],
  }
  let response = ''
  let reason
  for await (const chunk of call.stream(request)) {
    signal.throwIfAborted()
    if (chunk.type === 'block-end' && chunk.block.type === 'text') {
      response += chunk.block.text
      if (response.length > 24000) fail('invalid-output')
    }
    if (chunk.type === 'usage') {
      const tokens = reported(chunk.usage)
      if (tokens) { attempt.tokens = tokens; attempt.estimated = false }
    }
    if (chunk.type === 'finish') reason = chunk.reason
  }
  signal.throwIfAborted()
  if (reason?.kind === 'error' || reason?.kind === 'aborted') throw reason.failure
  if (!reason || (reason.kind === 'stop' && !response.trim())) fail('EMPTY_RESPONSE')
  if (reason.kind !== 'stop') fail('invalid-output')
  return response
}

/** Persist a conservative reservation before each call, including retries and process crashes. */
export async function routeBatch({ llm, state, run, batch, signal, commit, validate }) {
  const input = prompt(batch.items)
  const bytes = Buffer.byteLength(input)
  const reserve = bytes + Buffer.byteLength(instruction) + 256 + outputLimit
  if (state.spent + reserve > state.config.limit) fail('budget')
  const { available } = await catalog(llm, state.config.routes)
  const candidates = ordered(state.config, available, bytes)
  if (candidates.length === 0) fail('unavailable')
  for (const route of candidates) {
    validate()
    if (state.spent + reserve > state.config.limit) fail('budget')
    const attempt = {
      provider: route.provider, model: route.model, tokens: reserve,
      estimated: true, status: 'running', cost: null,
    }
    run.attempts.push(attempt)
    state.spent += reserve
    await commit()
    validate()
    const timeout = AbortSignal.timeout(45000)
    const current = AbortSignal.any([signal, timeout])
    let result
    try {
      const text = await generate(llm, route, input, current, attempt, validate)
      result = parseAnswer(text, batch.items)
      attempt.status = 'success'
    } catch (error) {
      let code = 'provider-error'
      if (error instanceof DreamError) code = error.message
      else if (disclosed.has(error?.code)) code = error.code
      if (timeout.aborted) code = 'TIMEOUT'
      if (signal.aborted) code = 'cancelled'
      attempt.status = code
    }
    state.spent += attempt.tokens - reserve
    if (route.rate !== null) attempt.cost = route.rate * attempt.tokens / 1_000_000
    if (result) return result
    if (!transient.has(attempt.status) || route === candidates.at(-1)) fail(attempt.status)
  }
}
