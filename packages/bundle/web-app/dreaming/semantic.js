/** Search is a separate, explicit request to an operator-configured remote embeddings API. */
import { fail } from './policy.js'
import { containsSecret, visible } from './memory.js'

export function embeddingConfig(env = process.env) {
  const url = env.HARNESS_EMBEDDING_URL
  const key = env.HARNESS_EMBEDDING_KEY
  const model = env.HARNESS_EMBEDDING_MODEL
  if (!url || !key || !model || !URL.canParse(url)) return
  const target = new URL(url)
  if (target.protocol !== 'https:' || target.username || target.password || target.hash) return
  return { url, key, model, host: target.host }
}

/** Limit the decoded payload too, including chunked responses and compressed data. */
export async function boundedJson(response, max) {
  const chunks = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.length
    if (size > max) fail('too-large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function similarity(ctx, state, workspace, query, signal, config = embeddingConfig(), send = fetch) {
  if (!state.config.enabled || !config) fail('embeddings')
  if (containsSecret(query)) fail('invalid')
  const sessions = new Set(visible(ctx, workspace, state))
  const candidates = state.memories.filter(m => m.state === 'approved' && m.kind !== 'skill' &&
    m.sources.some(s => sessions.has(s.session)))
  if (!candidates.length) return []
  if (ctx.workspaceRegistry.get(workspace.id)?.path !== workspace.path) fail('missing')
  const input = [query, ...candidates.map(m => m.text)]
  try {
    const result = await send(config.url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.key },
      body: JSON.stringify({ model: config.model, input, encoding_format: 'float' }),
    })
    if (!result.ok) { await result.body?.cancel(); fail('embeddings') }
    const { data } = await boundedJson(result, 16 * 1024 * 1024)
    if (!Array.isArray(data) || data.length !== input.length) fail('embeddings')
    const vectors = data.sort((a, b) => a.index - b.index).map(({ index, embedding: v }, i) => {
      if (index !== i || !Array.isArray(v) || !v.length || v.length > 8192 ||
        v.length !== data[0].embedding.length || !v.every(Number.isFinite)) fail('embeddings')
      const norm = Math.hypot(...v)
      if (!norm || !Number.isFinite(norm)) fail('embeddings')
      return v.map(n => n / norm)
    })
    return candidates.map((m, i) => ({
      id: m.id, score: vectors[0].reduce((sum, n, j) => sum + n * vectors[i + 1][j], 0),
    })).sort((a,b) => b.score - a.score).slice(0, 10)
  } catch { fail('embeddings') }
}
