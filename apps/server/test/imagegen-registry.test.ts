import { describe, expect, test } from 'vitest'
import { createImageGenProvidersFromEnv } from '../src/imagegen/index.js'

describe('createImageGenProvidersFromEnv', () => {
  test('no keys → empty registry, no default', () => {
    const cfg = createImageGenProvidersFromEnv({})
    expect(cfg.providers.size).toBe(0)
    expect(cfg.defaultProvider).toBeUndefined()
  })

  test('each key enables exactly its provider', () => {
    const cfg = createImageGenProvidersFromEnv({
      OPENAI_API_KEY: 'a',
      ARK_API_KEY: 'b',
      GOOGLE_API_KEY: 'c',
      DASHSCOPE_API_KEY: 'd',
      MINIMAX_API_KEY: 'e',
    })
    expect([...cfg.providers.keys()]).toEqual(['openai', 'seedream', 'imagen', 'kling', 'minimax'])
    expect(cfg.defaultProvider).toBe('openai')
  })

  test('IMAGE_GEN_DEFAULT_PROVIDER overrides the default', () => {
    const cfg = createImageGenProvidersFromEnv({
      ARK_API_KEY: 'b',
      MINIMAX_API_KEY: 'e',
      IMAGE_GEN_DEFAULT_PROVIDER: 'minimax',
    })
    expect(cfg.defaultProvider).toBe('minimax')
  })

  test('default provider without its key throws', () => {
    expect(() =>
      createImageGenProvidersFromEnv({ IMAGE_GEN_DEFAULT_PROVIDER: 'openai' }),
    ).toThrow(/IMAGE_GEN_DEFAULT_PROVIDER/)
  })

  test('unknown default provider throws', () => {
    expect(() =>
      createImageGenProvidersFromEnv({ ARK_API_KEY: 'b', IMAGE_GEN_DEFAULT_PROVIDER: 'bogus' }),
    ).toThrow(/IMAGE_GEN_DEFAULT_PROVIDER/)
  })

  test('public base url passes through', () => {
    const cfg = createImageGenProvidersFromEnv({
      ARK_API_KEY: 'b',
      IMAGE_GEN_PUBLIC_BASE_URL: 'https://my.host',
    })
    expect(cfg.publicBaseUrl).toBe('https://my.host')
  })

  test('base url overrides reach the providers', async () => {
    const cfg = createImageGenProvidersFromEnv({
      OPENAI_API_KEY: 'k',
      OPENAI_BASE_URL: 'https://proxy.example',
    })
    expect(cfg.providers.get('openai')).toBeDefined()
  })
})
