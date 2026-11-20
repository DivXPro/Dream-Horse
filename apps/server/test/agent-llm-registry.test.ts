import { describe, expect, test } from 'vitest'
import { createAgentLlmProvidersFromEnv } from '@dreamloom/agent-runtime'
import { normalizeKimiBaseUrl } from '@dreamloom/agent-runtime/agent/llm/kimi'

describe('createAgentLlmProvidersFromEnv', () => {
  test('no keys → empty registry, no default', () => {
    const cfg = createAgentLlmProvidersFromEnv({})
    expect(cfg.providers.size).toBe(0)
    expect(cfg.defaultProvider).toBeUndefined()
  })

  test('each key enables exactly its provider, deepseek first as primary', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      KIMI_API_KEY: 'k',
      ANTHROPIC_API_KEY: 'b',
      OPENAI_API_KEY: 'o',
      DEEPSEEK_API_KEY: 'c',
    })
    expect([...cfg.providers.keys()]).toEqual(['deepseek', 'openai', 'anthropic', 'kimi'])
    expect(cfg.defaultProvider).toBe('deepseek')
  })

  test('without deepseek key the fallback default follows registration order', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      KIMI_API_KEY: 'k',
      ANTHROPIC_API_KEY: 'b',
      OPENAI_API_KEY: 'o',
    })
    expect(cfg.defaultProvider).toBe('openai')
  })

  test('AGENT_LLM_DEFAULT_PROVIDER overrides the default', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      ANTHROPIC_API_KEY: 'b',
      KIMI_API_KEY: 'k',
      AGENT_LLM_DEFAULT_PROVIDER: 'anthropic',
    })
    expect(cfg.defaultProvider).toBe('anthropic')
  })

  test('default provider without its key throws', () => {
    expect(() =>
      createAgentLlmProvidersFromEnv({ AGENT_LLM_DEFAULT_PROVIDER: 'kimi' }),
    ).toThrow(/AGENT_LLM_DEFAULT_PROVIDER/)
  })

  test('OpenCode Go supports a model override and preserves the existing fallback order', () => {
    const defaults = createAgentLlmProvidersFromEnv({ OPENCODE_GO_API_KEY: 'go-key' })
    expect(defaults.defaultProvider).toBe('opencode-go')
    expect(defaults.providers.get('opencode-go')?.capabilities).toEqual({
      models: ['deepseek-v4.1-flash'],
      toolCalling: true,
    })

    const custom = createAgentLlmProvidersFromEnv({
      DEEPSEEK_API_KEY: 'deepseek-key',
      OPENCODE_GO_API_KEY: 'go-key',
      AGENT_OPENCODE_GO_MODEL: 'glm-5.3-flash',
    })
    expect(custom.defaultProvider).toBe('deepseek')
    expect(custom.providers.get('opencode-go')?.capabilities.models).toEqual(['glm-5.3-flash'])
  })

  test('Magpie requires the local gateway capability and defaults to the DeepSeek Flash routing group', () => {
    expect(createAgentLlmProvidersFromEnv({ MAGPIE_API_KEY: 'magpie-dreamloom' }).providers.has('magpie')).toBe(false)

    const defaults = createAgentLlmProvidersFromEnv({ MAGPIE_ENABLED: '1' })
    expect(defaults.defaultProvider).toBe('magpie')
    expect(defaults.providers.get('magpie')?.capabilities).toEqual({
      models: ['group/deepseek-flash'],
      toolCalling: true,
    })

    const custom = createAgentLlmProvidersFromEnv({
      OPENCODE_GO_API_KEY: 'go-key',
      MAGPIE_ENABLED: '1',
      MAGPIE_API_KEY: 'magpie-dreamloom',
      AGENT_MAGPIE_MODEL: 'group/other-models',
    })
    expect(custom.defaultProvider).toBe('opencode-go')
    expect(custom.providers.get('magpie')?.capabilities.models).toEqual(['group/other-models'])

    expect(createAgentLlmProvidersFromEnv({
      MAGPIE_ENABLED: '1',
      MAGPIE_BASE_URL: 'https://magpie.example/v1',
    }).providers.has('magpie')).toBe(false)
  })

  test('Kimi Code base URL gets exactly one /v1 suffix', () => {
    expect(normalizeKimiBaseUrl('https://api.kimi.com/coding')).toBe('https://api.kimi.com/coding/v1')
    expect(normalizeKimiBaseUrl('https://api.kimi.com/coding/')).toBe('https://api.kimi.com/coding/v1')
    expect(normalizeKimiBaseUrl('https://api.kimi.com/coding/v1')).toBe('https://api.kimi.com/coding/v1')
    expect(normalizeKimiBaseUrl('https://api.moonshot.cn/anthropic')).toBe(
      'https://api.moonshot.cn/anthropic/v1',
    )
  })

  test('Kimi defaults to k3.1-pro with image input', () => {
    const cfg = createAgentLlmProvidersFromEnv({ KIMI_API_KEY: 'a' })
    expect(cfg.providers.get('kimi')?.capabilities).toMatchObject({
      models: ['k3.1-pro'],
      toolCalling: true,
    })
    expect(cfg.providers.get('kimi')?.capabilities.nativeFileMediaTypes).toContain('image/png')
    expect(cfg.providers.get('kimi')?.providerOptions).toEqual({ anthropic: { effort: 'high' } })
  })

  test('custom Kimi model reaches capabilities; MOONSHOT_API_KEY is accepted', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      MOONSHOT_API_KEY: 'a',
      AGENT_KIMI_MODEL: 'k3.1-pro[1m]',
    })
    expect(cfg.providers.get('kimi')?.capabilities.models).toEqual(['k3.1-pro[1m]'])
  })

  test('OpenAI defaults to gpt-5, AGENT_OPENAI_MODEL overrides', () => {
    const cfg = createAgentLlmProvidersFromEnv({ OPENAI_API_KEY: 'a' })
    expect(cfg.providers.get('openai')?.capabilities).toMatchObject({
      models: ['gpt-5'],
      toolCalling: true,
    })
    const custom = createAgentLlmProvidersFromEnv({
      OPENAI_API_KEY: 'a',
      AGENT_OPENAI_MODEL: 'gpt-5.1',
    })
    expect(custom.providers.get('openai')?.capabilities.models).toEqual(['gpt-5.1'])
  })

  test('deepseek defaults to deepseek-flash, AGENT_DEEPSEEK_MODEL overrides', () => {
    const cfg = createAgentLlmProvidersFromEnv({ DEEPSEEK_API_KEY: 'a' })
    expect(cfg.providers.get('deepseek')?.capabilities).toEqual({
      models: ['deepseek-flash'],
      toolCalling: true,
    })
    const custom = createAgentLlmProvidersFromEnv({
      DEEPSEEK_API_KEY: 'a',
      AGENT_DEEPSEEK_MODEL: 'deepseek-v4-pro',
    })
    expect(custom.providers.get('deepseek')?.capabilities.models).toEqual(['deepseek-v4-pro'])
  })
})
