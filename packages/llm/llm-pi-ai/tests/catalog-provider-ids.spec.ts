import { describe, expect, it, vi } from 'vitest'

// The installed catalog is fixed, so the three provider postures the
// configurable-provider directory distinguishes are replaced at the pi-ai
// boundary: one ships a chat model, one ships only a classifier model, and one
// lists no model of any type (the posture of a deployment whose pi-ai stub has
// no catalog data, such as the browser-worker preview).
vi.mock('@earendil-works/pi-ai/providers/all', async importOriginal => ({
  ...await importOriginal<typeof import('@earendil-works/pi-ai/providers/all')>(),
  builtinProviders: () => [
    { id: 'chat-provider', getModels: () => [{ id: 'chat-model' }] },
    { id: 'classifier-provider', getModels: () => [], getAllModels: () => [{ id: 'classifier-model', type: 'classifier' }] },
    { id: 'uncataloged-provider', getModels: () => [] },
    { id: 'subq', getModels: () => [{ id: 'installed-chat' }] },
  ],
}))

import { catalogModels, catalogProvider, catalogProviderIds } from '../src/catalog.ts'

describe('catalog provider ids', () => {
  it('drops a provider that lists only non-chat models and keeps one that lists none', () => {
    expect(catalogProviderIds()).toEqual(['chat-provider', 'subq', 'uncataloged-provider'])
  })

  it('uses the installed SubQ catalog when present', () => {
    expect([...catalogModels('subq').keys()]).toEqual(['installed-chat'])
  })

  it('answers no catalog provider or models for the provider it drops', () => {
    expect(catalogProvider('classifier-provider')).toBeUndefined()
    expect(catalogModels('classifier-provider').size).toBe(0)
    expect(catalogProvider('uncataloged-provider')).toMatchObject({ id: 'uncataloged-provider' })
    expect([...catalogModels('chat-provider').keys()]).toEqual(['chat-model'])
  })
})
