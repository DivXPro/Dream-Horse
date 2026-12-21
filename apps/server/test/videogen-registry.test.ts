import { describe, expect, test } from 'vitest'
import { createVideoGenProvidersFromEnv } from '../src/videogen/index.js'

describe('createVideoGenProvidersFromEnv', () => {
  test('no keys → empty registry, no default', () => {
    const cfg = createVideoGenProvidersFromEnv({})
    expect(cfg.providers.size).toBe(0)
    expect(cfg.defaultProvider).toBeUndefined()
  })

  test('each key enables exactly its video provider', () => {
    const cfg = createVideoGenProvidersFromEnv({
      ARK_API_KEY: 'a',
      KLING_API_KEY: 'b',
      GOOGLE_API_KEY: 'c',
      MINIMAX_API_KEY: 'd',
      DASHSCOPE_API_KEY: 'e',
      HAPPYWAN_BASE_URL: 'https://ws-1.cn-beijing.maas.aliyuncs.com',
      PIXVERSE_API_KEY: 'f',
      RUNWAY_API_KEY: 'g',
    })
    expect([...cfg.providers.keys()]).toEqual([
      'seedance', 'kling-video', 'veo', 'minimax-video', 'happywan', 'pixverse', 'runway',
    ])
    expect(cfg.defaultProvider).toBe('seedance')
  })

  test('DASHSCOPE_API_KEY no longer enables the video provider', () => {
    const cfg = createVideoGenProvidersFromEnv({ DASHSCOPE_API_KEY: 'b' })
    expect(cfg.providers.has('kling-video')).toBe(false)
    expect(cfg.providers.has('happywan')).toBe(false)
  })

  test('happywan requires a workspace base URL and runway accepts RUNWAYML_API_SECRET', () => {
    const withDashscopeBase = createVideoGenProvidersFromEnv({
      DASHSCOPE_API_KEY: 'b',
      DASHSCOPE_BASE_URL: 'https://ws-2.cn-beijing.maas.aliyuncs.com',
    })
    expect(withDashscopeBase.providers.has('happywan')).toBe(true)
    const runway = createVideoGenProvidersFromEnv({ RUNWAYML_API_SECRET: 'rw' })
    expect(runway.providers.has('runway')).toBe(true)
    const pixverse = createVideoGenProvidersFromEnv({ PIXVERSE_API_KEY: 'px' })
    expect(pixverse.providers.has('pixverse')).toBe(true)
  })

  test('VIDEO_GEN_DEFAULT_PROVIDER overrides the default', () => {
    const cfg = createVideoGenProvidersFromEnv({
      ARK_API_KEY: 'a',
      MINIMAX_API_KEY: 'd',
      VIDEO_GEN_DEFAULT_PROVIDER: 'minimax-video',
    })
    expect(cfg.defaultProvider).toBe('minimax-video')
  })

  test('default provider without its key throws', () => {
    expect(() =>
      createVideoGenProvidersFromEnv({ VIDEO_GEN_DEFAULT_PROVIDER: 'veo' }),
    ).toThrow(/VIDEO_GEN_DEFAULT_PROVIDER/)
  })

  test('unknown default provider throws', () => {
    expect(() =>
      createVideoGenProvidersFromEnv({ ARK_API_KEY: 'a', VIDEO_GEN_DEFAULT_PROVIDER: 'bogus' }),
    ).toThrow(/VIDEO_GEN_DEFAULT_PROVIDER/)
  })

  test('VIDEO_GEN_PUBLIC_BASE_URL wins; IMAGE_GEN_PUBLIC_BASE_URL is the fallback', () => {
    expect(
      createVideoGenProvidersFromEnv({ ARK_API_KEY: 'a', VIDEO_GEN_PUBLIC_BASE_URL: 'https://v.host', IMAGE_GEN_PUBLIC_BASE_URL: 'https://i.host' }).publicBaseUrl,
    ).toBe('https://v.host')
    expect(
      createVideoGenProvidersFromEnv({ ARK_API_KEY: 'a', IMAGE_GEN_PUBLIC_BASE_URL: 'https://i.host' }).publicBaseUrl,
    ).toBe('https://i.host')
    expect(createVideoGenProvidersFromEnv({ ARK_API_KEY: 'a' }).publicBaseUrl).toBeUndefined()
  })

  test('base url overrides reach the providers', () => {
    const cfg = createVideoGenProvidersFromEnv({
      GOOGLE_API_KEY: 'k',
      GOOGLE_VIDEO_BASE_URL: 'https://proxy.example',
    })
    expect(cfg.providers.get('veo')).toBeDefined()
  })

  test('obsolete LibTV environment settings no longer enable generation or reference publishing', () => {
    const cfg = createVideoGenProvidersFromEnv({
      LIBTV_ACCESS_TOKEN: 'libtv-token',
      LIBTV_PROJECT_ID: '95336c8227484b99a408e3a32341c9ff',
      VIDEO_GEN_DEFAULT_PROVIDER: 'libtv',
    })
    expect(cfg.providers.size).toBe(0)
    expect(cfg.defaultProvider).toBeUndefined()
    expect(cfg.referencePublisher).toBeUndefined()
  })
})
