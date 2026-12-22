/** Provider definitions shared by runtime catalog lookup and credential metadata generation. */

import type { Model, ModelCost, Provider } from '@earendil-works/pi-ai'
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy'
import { builtinProviders } from '@earendil-works/pi-ai/providers/all'

/** The adapter does not estimate spend for models without installed pricing. */
export const NO_COST: ModelCost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }

const SUBQ_BASE_URL = 'https://api.subq.ai/v1'
const SUBQ_KEY = 'SUBQ_API_KEY'

/**
 * Default selector label shared by unconfigured and active routes.
 * @param provider - Stable route key used by settings and recorded sessions.
 * @returns The product name when the route has one, otherwise its key.
 */
export function defaultProviderName(provider: string): string {
  if (provider === 'nvidia') return 'NVIDIA NIM'
  if (provider === 'subq') return 'SubQ'
  return provider
}

/** SubQ Snap uses the Decisions API. Only Savant accepts chat messages and tools. */
function subqProvider(): Provider {
  const models: Model<'openai-completions'>[] = [
    { id: 'subq-savant-latest', name: 'SubQ Savant' },
    { id: 'subq-savant-1.4', name: 'SubQ Savant 1.4' },
    { id: 'subq-savant-1.5', name: 'SubQ Savant 1.5' },
  ].map(({ id, name }) => ({
    id,
    name,
    provider: 'subq',
    api: 'openai-completions',
    baseUrl: SUBQ_BASE_URL,
    input: ['text', 'image'],
    contextWindow: 4_000_000,
    maxTokens: 128_000,
    cost: NO_COST,
    reasoning: true,
    thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: 'high', max: 'max' },
    samplingParams: { temperature: 1 },
    compat: { maxTokensField: 'max_tokens', supportsStore: false, supportsLongCacheRetention: false, supportsReasoningEffort: true },
  }))
  return {
    id: 'subq',
    name: defaultProviderName('subq'),
    baseUrl: SUBQ_BASE_URL,
    auth: { apiKey: {
      name: 'SubQ API key',
      async login(session) {
        session.signal.throwIfAborted()
        const key = await session.prompt({ type: 'secret', message: 'Enter SubQ API key' })
        session.signal.throwIfAborted()
        return { type: 'api_key', key }
      },
      async resolve({ ctx, credential, signal }) {
        signal.throwIfAborted()
        const key = credential?.key ?? await ctx.env(SUBQ_KEY)
        signal.throwIfAborted()
        if (!key) return undefined
        return { auth: { apiKey: key }, source: credential?.key === undefined ? SUBQ_KEY : 'stored credential' }
      },
    } },
    getModels: () => models,
    ...openAICompletionsApi(),
  }
}

/**
 * Prefer the installed implementation when pi-ai supplies SubQ itself.
 * @returns Constructible providers in selector order, including non-chat providers for metadata generation.
 */
export function catalogCandidates(): Provider[] {
  const providers = builtinProviders()
  if (!providers.some(provider => provider.id === 'subq')) providers.push(subqProvider())
  return providers.sort((left, right) => left.id.localeCompare(right.id))
}
