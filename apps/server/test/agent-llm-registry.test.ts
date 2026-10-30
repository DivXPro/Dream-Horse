import { describe, expect, test } from 'vitest'
import { createAgentLlmProvidersFromEnv } from '../src/agent/llm/index.js'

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

  test('custom Kimi model reaches capabilities; MOONSHOT_API_KEY is accepted', () => {
    const cfg = createAgentLlmProvidersFromEnv({
      MOONSHOT_API_KEY: 'a',
      AGENT_KIMI_MODEL: 'kimi-k3.1-pro',
    })
    expect(cfg.providers.get('kimi')?.capabilities.models).toEqual(['kimi-k3.1-pro'])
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
